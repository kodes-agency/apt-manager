// The door-code reconciler (architecture 7.3), run every 5 minutes and right after check-in, release or a stay
// change, inside the job lease. Step 2: wanted codes against `access_grant`, applied in ONE transaction. Steps 3-5:
// one key list, then creates and deletes OUTSIDE any transaction, each result recorded with `transitionGrant` in its
// own short write (the calls themselves are in reconcile-calls.ts). Returns the access facts for the alerts step; it
// raises no alert itself. Logs counts and ids only: never a create action, a Grant or a key list (they hold PINs).
import {
  diffGrants,
  needsKeyList,
  reconcileWithKeypads,
  staySignals,
} from '#/modules/access'
import {
  applyDiffActions,
  cryptoPinRandom,
  listAccessPoints,
  loadReconcilerGrants,
  transitionGrant,
} from '#/modules/access/index.server'
import type {
  AccessSignal,
  AccessStay,
  CopyDeletes,
  DeviceId,
  DiffInput,
  Grant,
  PinChange,
  PinRandom,
  ProviderCode,
  ProviderErrorKind,
  ReconcileAction,
} from '#/modules/access'
import type { ApplyFailure } from '#/modules/access/index.server'
import type { StayTimeSettings } from '#/modules/stays'
import type { AppDb } from '#/platform/db/client'
import { logError, logInfo } from '#/platform/log'
import { newId } from '#/shared/ids'
import { grantRules, loadStaysForReconcile } from './access-support'
import { keepCopyDeletesOnly, readCopyDeletes } from './copy-deletes'
import type { SwitchBotCalls } from '#/platform/state/integration-state'
import { failureOf, logRefusals, runCalls } from './reconcile-calls'
import type { CallDeps, OfflineDevice } from './reconcile-calls'
import { saveRunCalls } from './switchbot-calls'

export type { OfflineDevice, SwitchBotCalls }

export interface ReconcileAccessDeps extends CallDeps {
  readonly stayTimes: StayTimeSettings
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
   * watch reacts), else the first keypad found offline (hub or keypad: only that keypad's calls stop), else
   * null.
   */
  readonly providerError: ProviderErrorKind | null
  /** The keypad whose create or delete hit `providerError`; null when the key list itself failed or for a refusal. */
  readonly providerErrorDeviceId: DeviceId | null
  /** Every keypad found offline this run (hub or keypad), one entry each: each gets its `device_offline` alert. */
  readonly offlineDevices: readonly OfflineDevice[]
  /**
   * Creates and deletes refused because the code's name does not start with this environment's prefix. Logged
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

/** The stays a run judges: those in the reconcile window, plus those of open or recent grants outside it. */
async function reconcileStays(
  db: AppDb,
  deps: Pick<ReconcileAccessDeps, 'cipher' | 'stayTimes'>,
  now: Date,
): Promise<readonly AccessStay[]> {
  const open = await loadReconcilerGrants(db, deps.cipher, { now })
  return loadStaysForReconcile(
    db,
    deps.cipher,
    now,
    deps.stayTimes,
    open.map((g) => g.stayId),
  )
}

export type StayJudgementDeps = Pick<
  ReconcileAccessDeps,
  'db' | 'cipher' | 'now' | 'settings' | 'stayTimes'
>

/**
 * The reconciler's judgement of the stays and settings alone (no room, no stay times, a window that cannot be built),
 * over the same stays as a full run, with no keypad call and no write. For while door codes are paused: the owner
 * fixes these in Beds24 or the settings, so their alerts must still resolve then.
 */
export async function judgeStaysOnly(
  deps: StayJudgementDeps,
): Promise<readonly AccessSignal[]> {
  const now = deps.now()
  const stays = await reconcileStays(deps.db, deps, now)
  return staySignals(stays, deps.settings, now)
}

async function diffInput(
  db: AppDb,
  deps: ReconcileAccessDeps,
  now: Date,
): Promise<DiffInput> {
  const stays = await reconcileStays(db, deps, now)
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
