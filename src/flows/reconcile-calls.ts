// The keypad calls of the door-code reconciler (architecture 7.3 steps 4-5): each create or delete is recorded on its
// grant in its own short write, outside any transaction, and the run stops on an account-wide failure or skips a
// keypad found offline. reconcile-access.ts plans the calls and reads the outcome. Logs ids and counts only: never a
// create action or a PIN.
import { ATTEMPT_FREE_REFUSALS, isOwnCode } from '#/modules/access'
import {
  loadGrantsForStay,
  transitionGrant,
} from '#/modules/access/index.server'
import type {
  AccessProvider,
  AccessSettings,
  CopyDeletes,
  DeviceId,
  Grant,
  GrantEvent,
  ProviderErrorKind,
  ReconcileAction,
} from '#/modules/access'
import type { ApplyError } from '#/modules/access/index.server'
import type { FieldCipher } from '#/platform/crypto/field-encryption'
import type { AppDb } from '#/platform/db/client'
import { logError, logInfo } from '#/platform/log'
import type { Result } from '#/shared/result'
import { grantRules } from './access-support'
import { addCopyDelete } from './copy-deletes'

/** What the calls need from the reconciler's services. */
export interface CallDeps {
  readonly db: AppDb
  readonly cipher: FieldCipher
  readonly provider: AccessProvider
  readonly now: () => Date
  readonly settings: AccessSettings
  /** `ACCESS_CODE_PREFIX` of this environment. */
  readonly prefix: string
}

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

export type CallAction = Exclude<ReconcileAction, { kind: 'transition' }>
type CreateAction = Extract<ReconcileAction, { kind: 'create_code' }>
type DeleteAction = Exclude<CallAction, CreateAction>

export interface OfflineDevice {
  readonly deviceId: DeviceId
  readonly kind: 'hub_offline' | 'device_offline'
}

const isOfflineKind = (
  kind: ProviderErrorKind | null,
): kind is OfflineDevice['kind'] =>
  kind === 'hub_offline' || kind === 'device_offline'

export interface CallState {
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
  deps: CallDeps,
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
  deps: CallDeps,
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
  deps: CallDeps,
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
  deps: CallDeps,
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
  deps: CallDeps,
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

export async function runCalls(
  deps: CallDeps,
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

/**
 * One line per run, however many grants were refused (a cloned database could refuse every one of them, every run).
 * The grant ids stay out: the count is the signal, and the run is reported as failed (`failureOf`).
 */
export function logRefusals(count: number): void {
  if (count === 0) return
  logError('access_calls_refused_foreign_name', null, { count })
}

/**
 * The failure to report: the one that stopped the run, else `unknown` when calls were refused for a foreign code name
 * (not a clean run: the job watch and the health ping react), else the first keypad found offline. Every offline
 * keypad is in `offlineDevices` for its own alert.
 */
export function failureOf(called: CallState): {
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
