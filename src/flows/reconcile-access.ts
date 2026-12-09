// The door-code reconciler (architecture 7.3), run every 5 minutes and right after check-in, release or a stay
// change, inside the job lease. Step 2: wanted codes against `access_grant`, applied in ONE transaction. Steps 3-5:
// one key list, then creates and deletes OUTSIDE any transaction, each result recorded with `transitionGrant` in its
// own short write. Returns the access facts for the alerts step; it raises no alert itself. Logs counts and ids only:
// never a create action, a Grant or a key list (they hold PINs).
import {
  ATTEMPT_FREE_REFUSALS,
  applyDiffActions,
  cryptoPinRandom,
  diffGrants,
  isOwnCode,
  listAccessPoints,
  loadGrantsForStay,
  loadReconcilerGrants,
  needsKeyList,
  reconcileWithKeypads,
  transitionGrant,
} from '#/modules/access'
import type {
  AccessProvider,
  AccessSettings,
  AccessSignal,
  ApplyError,
  ApplyFailure,
  CopyDeletes,
  DeviceId,
  DiffInput,
  Grant,
  GrantEvent,
  PinChange,
  PinRandom,
  ProviderCode,
  ProviderErrorKind,
  ReconcileAction,
} from '#/modules/access'
import type { StayTimeSettings } from '#/modules/stays'
import type { FieldCipher } from '#/platform/crypto/field-encryption'
import type { AppDb } from '#/platform/db/client'
import { logError, logInfo } from '#/platform/log'
import { newId } from '#/shared/ids'
import type { Result } from '#/shared/result'
import { grantRules, loadStaysForReconcile } from './access-support'
import {
  addCopyDelete,
  keepCopyDeletesOnly,
  readCopyDeletes,
} from './copy-deletes'
import type { SwitchBotCalls } from '#/platform/state/integration-state'
import { saveRunCalls } from './switchbot-calls'

/** After one of these, no more SwitchBot calls this run (architecture 7.3 step 5): they hit the whole account. */
const RUN_STOP_KINDS: ReadonlySet<ProviderErrorKind> = new Set([
  'unauthorized',
  'rate_limited',
  'network',
])

/**
 * After one of these, no more calls for that keypad this run, but the other keypads go on: a hub or keypad that is
 * offline says nothing about another apartment's (L3-04).
 */
const DEVICE_STOP_KINDS: ReadonlySet<ProviderErrorKind> = new Set([
  'hub_offline',
  'device_offline',
])

const isStop = (kind: ProviderErrorKind): boolean =>
  RUN_STOP_KINDS.has(kind) || DEVICE_STOP_KINDS.has(kind)

export type { SwitchBotCalls }

export interface ReconcileAccessDeps {
  readonly db: AppDb
  readonly cipher: FieldCipher
  readonly provider: AccessProvider
  readonly now: () => Date
  readonly settings: AccessSettings
  readonly stayTimes: StayTimeSettings
  /** `ACCESS_CODE_PREFIX` of this environment. */
  readonly prefix: string
  readonly random?: PinRandom
  readonly newId?: () => string
  /** The SwitchBot adapter's `callCount`: read before and after the run, the difference is added to the day's total. */
  readonly callCount?: () => SwitchBotCalls
  /** SwitchBot's daily call limit, for the `switchbot_calls_high` fact and the quota log line. */
  readonly dailyCallLimit?: number
}

/** A shown PIN changed (decision 67), with the stay it belongs to (for the `code_changed` alert). */
export interface CodeChange extends PinChange {
  readonly stayId: string
}

export interface ReconcileCounts {
  readonly planned: number
  readonly transitions: number
  readonly creates: number
  readonly createFailures: number
  readonly deletes: number
  readonly deleteFailures: number
  readonly conflicts: number
}

export interface ReconcileAccessResult {
  /** Facts for the alerts step (deduplicated). */
  readonly signals: readonly AccessSignal[]
  /** A shown PIN changed (decision 67): the owner gets a ready chat message, urgent inside the protection window. */
  readonly codeChanges: readonly CodeChange[]
  /**
   * The SwitchBot failure of this run: the one that stopped every call (unauthorized, rate limit, network), else
   * `unknown` when calls were refused for a foreign code name (`refusedForeignNames`; the run is unclean and the job
   * watch reacts), else the first keypad found offline (hub or keypad: only that keypad's calls stop, L3-04), else
   * null.
   */
  readonly providerError: ProviderErrorKind | null
  /** The keypad whose create or delete hit `providerError`; null when the key list itself failed or for a refusal. */
  readonly providerErrorDeviceId: DeviceId | null
  /** Every keypad found offline this run (hub or keypad), one entry each: each gets its `device_offline` alert. */
  readonly offlineDevices: readonly OfflineDevice[]
  /**
   * Creates and deletes refused because the code's name does not start with this environment's prefix (L3-09). Logged
   * as one line per run; any makes the run unclean.
   */
  readonly refusedForeignNames: number
  /** Whether the key list was read (false: skipped because nothing needed it, or it failed). */
  readonly keyListRead: boolean
  /** Whether this run called SwitchBot at all (false when no grant needed the key list). */
  readonly switchBotCalled: boolean
  /** The diff could not be applied (a concurrent owner action); the keypad step ran on fresh rows. */
  readonly diffConflict: boolean
  readonly counts: ReconcileCounts
  /** Keypads where a create or delete came back without a stop error this run: they are online (alerts step). */
  readonly answeredDeviceIds: readonly DeviceId[]
  /** The day's stored SwitchBot calls after this run (all runs and processes); null without a call count. */
  readonly switchbotCalls: SwitchBotCalls | null
  /** SwitchBot's daily call limit; null when not given. */
  readonly switchbotCallLimit: number | null
}

interface DiffOutcome {
  readonly grants: readonly Grant[]
  readonly signals: readonly AccessSignal[]
  readonly codeChanges: readonly CodeChange[]
  readonly planned: number
  readonly transitions: number
  readonly conflict: boolean
}

class DiffRolledBack extends Error {
  constructor(
    readonly failure: ApplyFailure,
    readonly signals: readonly AccessSignal[],
  ) {
    super('access diff rolled back')
  }
}

async function diffInput(
  db: AppDb,
  deps: ReconcileAccessDeps,
  now: Date,
): Promise<DiffInput> {
  const open = await loadReconcilerGrants(db, deps.cipher, { now })
  const stays = await loadStaysForReconcile(
    db,
    deps.cipher,
    now,
    deps.stayTimes,
    open.map((g) => g.stayId),
  )
  const grants = await loadReconcilerGrants(db, deps.cipher, {
    now,
    stayIds: stays.map((s) => s.id),
  })
  const accessPoints = await listAccessPoints(db)
  return {
    stays,
    accessPoints,
    grants,
    settings: deps.settings,
    now,
    prefix: deps.prefix,
    random: deps.random ?? cryptoPinRandom,
    newId: deps.newId ?? newId,
  }
}

async function applyDiff(
  deps: ReconcileAccessDeps,
  now: Date,
): Promise<DiffOutcome> {
  return deps.db.transaction(async (tx) => {
    const input = await diffInput(tx, deps, now)
    const diff = diffGrants(input)
    const applied = await applyDiffActions(tx, deps.cipher, diff.actions, {
      grants: input.grants,
      rules: grantRules(deps.settings),
    })
    if (!applied.ok) throw new DiffRolledBack(applied.error, diff.signals)
    const plans = diff.actions.flatMap((a) => (a.kind === 'plan' ? [a] : []))
    return {
      grants: applied.value,
      signals: diff.signals,
      codeChanges: plans.flatMap((p) =>
        p.pinChange ? [{ ...p.pinChange, stayId: p.grant.stayId }] : [],
      ),
      planned: plans.length,
      transitions: diff.actions.length - plans.length,
      conflict: false,
    }
  })
}

async function diffStep(
  deps: ReconcileAccessDeps,
  now: Date,
): Promise<DiffOutcome> {
  try {
    return await applyDiff(deps, now)
  } catch (error) {
    if (!(error instanceof DiffRolledBack)) throw error
    const { kind, grantId, actionIndex } = error.failure
    logError('access_diff_conflict', null, { kind, grantId, actionIndex })
    const grants = await loadReconcilerGrants(deps.db, deps.cipher, { now })
    return {
      grants,
      signals: error.signals,
      codeChanges: [],
      planned: 0,
      transitions: 0,
      conflict: true,
    }
  }
}

interface KeypadOutcome {
  readonly signals: readonly AccessSignal[]
  readonly providerError: ProviderErrorKind | null
  readonly providerErrorDeviceId: DeviceId | null
  readonly offlineDevices: readonly OfflineDevice[]
  readonly refusedForeignNames: number
  readonly keyListRead: boolean
  readonly switchBotCalled: boolean
  readonly transitions: number
  readonly creates: number
  readonly createFailures: number
  readonly deletes: number
  readonly deleteFailures: number
  readonly conflicts: number
  readonly answeredDeviceIds: readonly DeviceId[]
}

const NO_KEYPAD_WORK: KeypadOutcome = {
  signals: [],
  providerError: null,
  providerErrorDeviceId: null,
  offlineDevices: [],
  refusedForeignNames: 0,
  keyListRead: false,
  switchBotCalled: false,
  transitions: 0,
  creates: 0,
  createFailures: 0,
  deletes: 0,
  deleteFailures: 0,
  conflicts: 0,
  answeredDeviceIds: [],
}

type TransitionAction = Extract<ReconcileAction, { kind: 'transition' }>
type CallAction = Exclude<ReconcileAction, { kind: 'transition' }>
type CreateAction = Extract<ReconcileAction, { kind: 'create_code' }>
type DeleteAction = Exclude<CallAction, CreateAction>

/** The key-list transitions (seen, missing, gone, ...) in one short transaction; a conflicting grant is skipped. */
async function applyTransitions(
  deps: ReconcileAccessDeps,
  grants: ReadonlyMap<string, Grant>,
  actions: readonly TransitionAction[],
): Promise<{
  readonly grants: ReadonlyMap<string, Grant>
  readonly done: number
  readonly conflicts: number
}> {
  const rules = grantRules(deps.settings)
  return deps.db.transaction(async (tx) => {
    let current = grants
    let conflicts = 0
    for (const action of actions) {
      const grant = current.get(action.grantId)
      if (grant === undefined) continue
      const result = await transitionGrant(tx, grant, action.event, rules)
      if (result.ok) current = new Map([...current, [grant.id, result.value]])
      else conflicts += 1
    }
    return { grants: current, done: actions.length - conflicts, conflicts }
  })
}

export interface OfflineDevice {
  readonly deviceId: DeviceId
  readonly kind: 'hub_offline' | 'device_offline'
}

const isOfflineKind = (
  kind: ProviderErrorKind | null,
): kind is OfflineDevice['kind'] =>
  kind === 'hub_offline' || kind === 'device_offline'

interface CallState {
  /** The failure that stopped every call this run (unauthorized, rate limit, network), else null. */
  readonly stoppedBy: ProviderErrorKind | null
  readonly stoppedOn: DeviceId | null
  /** Keypads whose hub or keypad was offline: their remaining calls are skipped, the others' go on. */
  readonly offline: readonly OfflineDevice[]
  readonly answered: readonly DeviceId[]
  readonly creates: number
  readonly createFailures: number
  readonly deletes: number
  readonly deleteFailures: number
  readonly conflicts: number
  /** Calls refused for a foreign code name (L3-09). */
  readonly refusals: number
}

interface CallOutcome {
  /** False when the call was skipped: the grant moved before it could be recorded as sent. */
  readonly called: boolean
  readonly ok: boolean
  readonly error: ProviderErrorKind | null
  readonly recorded: boolean
  /** The call was refused before it left: its code name is not this environment's (L3-09). */
  readonly refused?: boolean
}

const SKIPPED: CallOutcome = {
  called: false,
  ok: false,
  error: null,
  recorded: false,
}

/** Nothing to record: the grant stays as it is. Counted in `refusals`, not as a conflict. */
const REFUSED: CallOutcome = {
  called: false,
  ok: false,
  error: null,
  recorded: true,
  refused: true,
}

async function record(
  deps: ReconcileAccessDeps,
  grant: Grant,
  event: GrantEvent,
): Promise<Result<Grant, ApplyError>> {
  const recorded = await transitionGrant(
    deps.db,
    grant,
    event,
    grantRules(deps.settings),
  )
  if (!recorded.ok) {
    logError('access_call_not_recorded', null, {
      grantId: grant.id,
      event: event.type,
      kind: recorded.error.kind,
    })
  }
  return recorded
}

/**
 * After a createKey that came back OK: if the grant was retired meanwhile (an owner action), the code may land for a
 * grant nobody wants. `create_landed` keeps it in (or moves it back to) revoking with a fresh `lastAttemptAt`, so the
 * revoke waits for the code and deletes it.
 */
async function guardLanded(
  deps: ReconcileAccessDeps,
  sent: Grant,
  at: Date,
): Promise<void> {
  const stored = (
    await loadGrantsForStay(deps.db, deps.cipher, sent.stayId)
  ).find((g) => g.id === sent.id)
  if (
    stored === undefined ||
    !['revoking', 'cancelled'].includes(stored.status)
  )
    return
  const moved = await record(deps, stored, { type: 'create_landed', at })
  if (moved.ok)
    logInfo('access_create_landed_retired', {
      grantId: sent.id,
      from: stored.status,
    })
}

/**
 * Record before sending (A1): `create_sent` is written first, in its own short write; if the grant moved meanwhile
 * the call is skipped. A failure only records its kind: the grant stays `creating`, because a timeout or an unknown
 * reply may still have reached the keypad (a retire then revokes, and the resend wait stops a duplicate). A refusal
 * from a down hub, keypad or quota also gives the attempt back (`create_refused`, C1).
 */
async function callCreate(
  deps: ReconcileAccessDeps,
  grant: Grant,
  action: CreateAction,
  now: Date,
): Promise<CallOutcome> {
  const claimed = await record(deps, grant, {
    type: 'create_sent',
    at: now,
    startsAt: action.code.startsAt,
  })
  if (!claimed.ok) return SKIPPED
  const result = await deps.provider.createCode(action.deviceId, action.code)
  if (!result.ok) {
    const kind = result.error.kind
    // A down hub, keypad or quota gives the attempt back (C1); anything else may have landed, or keeps failing.
    const event: GrantEvent = ATTEMPT_FREE_REFUSALS.has(kind)
      ? { type: 'create_refused', at: now, error: kind }
      : { type: 'call_failed', at: now, error: kind }
    const failed = await record(deps, claimed.value, event)
    return {
      called: true,
      ok: false,
      error: result.error.kind,
      recorded: failed.ok,
    }
  }
  await guardLanded(deps, claimed.value, deps.now())
  return { called: true, ok: true, error: null, recorded: true }
}

/**
 * A delete at the keypad, then its result recorded on the grant. A copy's delete changes no grant: a successful one
 * is counted in the grant's copy deletes instead (C3), once per run however many copies it had.
 */
async function callDelete(
  deps: ReconcileAccessDeps,
  grant: Grant,
  action: DeleteAction,
  now: Date,
  copyDeletes: ReadonlyMap<string, CopyDeletes>,
): Promise<CallOutcome> {
  const result = await deps.provider.deleteCode(
    action.deviceId,
    action.providerCodeId,
  )
  const error = result.ok ? null : result.error.kind
  if (action.kind === 'delete_duplicate') {
    logInfo('access_duplicate_deleted', { grantId: grant.id, ok: result.ok })
    if (result.ok)
      await addCopyDelete(deps.db, grant.id, copyDeletes.get(grant.id), now)
    return { called: true, ok: result.ok, error, recorded: true }
  }
  const event: GrantEvent = result.ok
    ? { type: 'delete_sent', at: now }
    : { type: 'call_failed', at: now, error: error ?? 'unknown' }
  const recorded = await record(deps, grant, event)
  return { called: true, ok: result.ok, error, recorded: recorded.ok }
}

/**
 * The code name a call would create or delete (a delete is found by the grant's key name). Every code of this
 * environment starts with its `ACCESS_CODE_PREFIX`; any other name belongs to the owner or to another environment.
 */
function codeNameOf(grant: Grant, action: CallAction): string {
  return action.kind === 'create_code'
    ? action.code.name
    : grant.providerKeyName
}

/**
 * Defence in depth (L3-09): a create or delete whose code name is not this environment's (`isOwnCode`: it starts with
 * the prefix, and an empty prefix claims nothing) is refused before it reaches SwitchBot. A restored or cloned
 * database must never let this environment create or delete codes it does not own; the grant stays as it is. The
 * caller counts the refusals and logs one line per run (names and PINs are not logged).
 */
async function callOne(
  deps: ReconcileAccessDeps,
  grant: Grant,
  action: CallAction,
  now: Date,
  copyDeletes: ReadonlyMap<string, CopyDeletes>,
): Promise<CallOutcome> {
  if (!isOwnCode(codeNameOf(grant, action), deps.prefix)) return REFUSED
  return action.kind === 'create_code'
    ? callCreate(deps, grant, action, now)
    : callDelete(deps, grant, action, now, copyDeletes)
}

function countCall(
  state: CallState,
  action: CallAction,
  outcome: CallOutcome,
): CallState {
  const conflicts = state.conflicts + (outcome.recorded ? 0 : 1)
  if (outcome.refused === true) {
    return { ...state, refusals: state.refusals + 1 }
  }
  if (!outcome.called) return { ...state, conflicts }
  const isCreate = action.kind === 'create_code'
  const failed = !outcome.ok
  const stops = outcome.error !== null && isStop(outcome.error)
  const stopsRun = outcome.error !== null && RUN_STOP_KINDS.has(outcome.error)
  const wentOffline =
    isOfflineKind(outcome.error) &&
    !state.offline.some((o) => o.deviceId === action.deviceId)
  return {
    stoppedBy: stopsRun ? outcome.error : state.stoppedBy,
    stoppedOn: stopsRun ? action.deviceId : state.stoppedOn,
    offline:
      wentOffline && isOfflineKind(outcome.error)
        ? [...state.offline, { deviceId: action.deviceId, kind: outcome.error }]
        : state.offline,
    answered:
      stops || state.answered.includes(action.deviceId)
        ? state.answered
        : [...state.answered, action.deviceId],
    creates: state.creates + (isCreate && !failed ? 1 : 0),
    createFailures: state.createFailures + (isCreate && failed ? 1 : 0),
    deletes: state.deletes + (!isCreate && !failed ? 1 : 0),
    deleteFailures: state.deleteFailures + (!isCreate && failed ? 1 : 0),
    conflicts,
    refusals: state.refusals,
  }
}

async function runCalls(
  deps: ReconcileAccessDeps,
  grants: ReadonlyMap<string, Grant>,
  actions: readonly CallAction[],
  now: Date,
  copyDeletes: ReadonlyMap<string, CopyDeletes>,
): Promise<CallState> {
  let state: CallState = {
    stoppedBy: null,
    stoppedOn: null,
    offline: [],
    answered: [],
    creates: 0,
    createFailures: 0,
    deletes: 0,
    deleteFailures: 0,
    conflicts: 0,
    refusals: 0,
  }
  for (const action of actions) {
    if (state.stoppedBy !== null) break
    if (state.offline.some((o) => o.deviceId === action.deviceId)) continue
    const grant = grants.get(action.grantId)
    if (grant === undefined) continue
    state = countCall(
      state,
      action,
      await callOne(deps, grant, action, now, copyDeletes),
    )
  }
  return state
}

function logUnreadablePins(grants: readonly Grant[]): void {
  grants
    .filter((g) => g.pin === null && ['planned', 'creating'].includes(g.status))
    .forEach((g) => logError('access_pin_missing', null, { grantId: g.id }))
}

async function keypadStep(
  deps: ReconcileAccessDeps,
  grants: readonly Grant[],
  now: Date,
): Promise<KeypadOutcome> {
  if (!needsKeyList(grants)) return NO_KEYPAD_WORK
  const listed = await deps.provider.listCodes()
  if (!listed.ok) {
    return {
      ...NO_KEYPAD_WORK,
      providerError: listed.error.kind,
      switchBotCalled: true,
    }
  }
  logUnreadablePins(grants)
  return reconcileListed(deps, grants, listed.value, now)
}

/**
 * One line per run, however many grants were refused (a cloned database could refuse every one of them, every run).
 * The grant ids stay out: the count is the signal, and the run is reported as failed (`failureOf`).
 */
function logRefusals(count: number): void {
  if (count === 0) return
  logError('access_calls_refused_foreign_name', null, { count })
}

/**
 * The failure to report: the one that stopped the run, else `unknown` when calls were refused for a foreign code name
 * (not a clean run: the job watch and the health ping react), else the first keypad found offline. Every offline
 * keypad is in `offlineDevices` for its own alert.
 */
function failureOf(called: CallState): {
  readonly providerError: ProviderErrorKind | null
  readonly providerErrorDeviceId: DeviceId | null
} {
  if (called.stoppedBy !== null) {
    return {
      providerError: called.stoppedBy,
      providerErrorDeviceId: called.stoppedOn,
    }
  }
  if (called.refusals > 0) {
    return { providerError: 'unknown', providerErrorDeviceId: null }
  }
  const firstOffline = called.offline.at(0)
  return {
    providerError: firstOffline?.kind ?? null,
    providerErrorDeviceId: firstOffline?.deviceId ?? null,
  }
}

async function reconcileListed(
  deps: ReconcileAccessDeps,
  grants: readonly Grant[],
  codes: ReadonlyMap<DeviceId, readonly ProviderCode[]>,
  now: Date,
): Promise<KeypadOutcome> {
  const rules = grantRules(deps.settings)
  const copyDeletes = await readCopyDeletes(deps.db)
  const plan = reconcileWithKeypads({ grants, codes, rules, now, copyDeletes })
  const transitions = plan.actions.flatMap((a) =>
    a.kind === 'transition' ? [a] : [],
  )
  const calls = plan.actions.flatMap((a) =>
    a.kind === 'transition' ? [] : [a],
  )
  const byId = new Map(grants.map((g) => [g.id, g]))
  const moved = await applyTransitions(deps, byId, transitions)
  const called = await runCalls(deps, moved.grants, calls, now, copyDeletes)
  await dropGoneCopyDeletes(deps.db, grants, codes, {
    stored: copyDeletes,
    withCopies: plan.grantsWithCopies,
  })
  logRefusals(called.refusals)
  const { providerError, providerErrorDeviceId } = failureOf(called)
  return {
    signals: plan.signals,
    providerError,
    providerErrorDeviceId,
    offlineDevices: called.offline,
    refusedForeignNames: called.refusals,
    keyListRead: true,
    switchBotCalled: true,
    transitions: moved.done,
    creates: called.creates,
    createFailures: called.createFailures,
    deletes: called.deletes,
    deleteFailures: called.deleteFailures,
    conflicts: moved.conflicts + called.conflicts,
    answeredDeviceIds: called.answered,
  }
}

/**
 * Keeps the copy deletes of grants that still have a copy listed, or whose keypad was not in the list (unknown);
 * the others' copies are gone, or the grant is.
 */
async function dropGoneCopyDeletes(
  db: AppDb,
  grants: readonly Grant[],
  codes: ReadonlyMap<DeviceId, readonly ProviderCode[]>,
  copies: {
    readonly stored: ReadonlyMap<string, CopyDeletes>
    readonly withCopies: readonly string[]
  },
): Promise<void> {
  if (copies.stored.size === 0) return
  const unlisted = grants.filter((g) => !codes.has(g.deviceId)).map((g) => g.id)
  await keepCopyDeletesOnly(db, [...copies.withCopies, ...unlisted])
}

function uniqueSignals(
  signals: readonly AccessSignal[],
): readonly AccessSignal[] {
  const byKey = new Map(signals.map((s) => [JSON.stringify(s), s]))
  return [...byKey.values()]
}

async function saveCallCount(
  deps: ReconcileAccessDeps,
  before: SwitchBotCalls | null,
  providerError: ProviderErrorKind | null,
): Promise<SwitchBotCalls | null> {
  if (deps.callCount === undefined || before === null) return null
  return saveRunCalls(deps.db, {
    before,
    after: deps.callCount(),
    providerError,
    dailyCallLimit: deps.dailyCallLimit ?? null,
    flow: 'reconcile-access',
  })
}

export async function reconcileAccess(
  deps: ReconcileAccessDeps,
): Promise<ReconcileAccessResult> {
  const now = deps.now()
  const callsBefore = deps.callCount?.() ?? null
  const diff = await diffStep(deps, now)
  const keypad = await keypadStep(deps, diff.grants, now)
  const switchbotCalls = await saveCallCount(
    deps,
    callsBefore,
    keypad.providerError,
  )
  const counts: ReconcileCounts = {
    planned: diff.planned,
    transitions: diff.transitions + keypad.transitions,
    creates: keypad.creates,
    createFailures: keypad.createFailures,
    deletes: keypad.deletes,
    deleteFailures: keypad.deleteFailures,
    conflicts: keypad.conflicts,
  }
  logInfo('access_reconciled', {
    ...counts,
    keyListRead: keypad.keyListRead,
    providerError: keypad.providerError ?? 'none',
    refusedForeignNames: keypad.refusedForeignNames,
    diffConflict: diff.conflict,
  })
  return {
    signals: uniqueSignals([...diff.signals, ...keypad.signals]),
    codeChanges: diff.codeChanges,
    providerError: keypad.providerError,
    providerErrorDeviceId: keypad.providerErrorDeviceId,
    offlineDevices: keypad.offlineDevices,
    refusedForeignNames: keypad.refusedForeignNames,
    keyListRead: keypad.keyListRead,
    switchBotCalled: keypad.switchBotCalled,
    diffConflict: diff.conflict,
    counts,
    answeredDeviceIds: keypad.answeredDeviceIds,
    switchbotCalls,
    switchbotCallLimit: deps.dailyCallLimit ?? null,
  }
}
