// The alerts step (architecture 7.5): turns the FACTS other flows report into owner alerts. Each source (a flow that
// checks something) reports every condition that holds now; this opens one alert per condition (`raiseAlert`
// dedupes and upgrades in place) and then resolves the open alerts of the kinds that source owns which it no longer
// reports. A source never resolves another source's kinds. Severity is decided by the alerts module alone.
// Logs counts, kinds and fixed reasons only: never a stay's data, a device id that failed its check, or text.
import { DEVICE_ID_PATTERN } from '#/modules/access'
import {
  KEYPAD_DEVICES,
  SOURCE_KINDS,
  buildAlert,
  dedupeKeyOf,
} from '#/modules/alerts'
import {
  raiseAlert,
  resolveAlertsByDedupeKey,
  resolveAlertsOfKindsExcept,
} from '#/modules/alerts/index.server'
import type {
  AlertKind,
  AlertSource,
  AlertSubject,
  BookingIgnoredReason,
  JobName,
  KeypadDevice,
  NearStayChange,
  StayRef,
  SyncFailureReason,
} from '#/modules/alerts'
import type { Alert, RaiseOutcome } from '#/modules/alerts/index.server'
import type { AccessSignal } from '#/modules/access'
import { listAccessPoints } from '#/modules/access/index.server'
import type { LinkFailureSignal } from '#/modules/guest-links'
import { getApartmentCode, getStayRecord } from '#/modules/stays/index.server'
import type { FieldCipher } from '#/platform/crypto/field-encryption'
import type { AppDb } from '#/platform/db/client'
import { logInfo } from '#/platform/log'

/** A shown PIN changed (decision 67). An event, not a state: raised once, never resolved by absence. */
export interface CodeChangedFact {
  readonly kind: 'code_changed'
  readonly stayId: string
  readonly withinProtectionWindow: boolean
}

/** SwitchBot said a hub or keypad is offline. `deviceId` is the device's MAC id. */
export interface DeviceOfflineFact {
  readonly kind: 'device_offline'
  readonly deviceId: string
  readonly device: KeypadDevice
}

/** A keypad's battery at or below the threshold (daily checks). */
export interface BatteryLowFact {
  readonly kind: 'battery_low'
  readonly deviceId: string
}

/** The day's stored SwitchBot calls reached half the daily limit (reconciler). Keyed by UTC day. */
export interface SwitchBotCallsHighFact {
  readonly kind: 'switchbot_calls_high'
  readonly day: string
  readonly callsToday: number
  readonly dailyLimit: number
}

export type AccessFact =
  AccessSignal | CodeChangedFact | DeviceOfflineFact | SwitchBotCallsHighFact
export type DailyAccessFact =
  | Extract<AccessSignal, { readonly kind: 'keypad_nearly_full' }>
  | BatteryLowFact
/**
 * The Beds24 pull failed this run (architecture 7.1; lead decision: one bad booking fails the pull). `reason`: the
 * vendor error kind or why the pull stopped; absent for an unexpected error.
 */
export interface PullFailedFact {
  readonly kind: 'sync_failing'
  readonly reason?: SyncFailureReason
}
/** SwitchBot refused the credentials (or the day's calls are used up: SwitchBot answers both the same way). */
export interface SwitchBotRefusedFact {
  readonly kind: 'sync_failing'
  readonly source: 'switchbot'
  readonly reason: 'unauthorized'
}
/** Stays in the alert-check window have a guest name that cannot be decrypted (a wrong or changed data key). */
export interface NamesUnreadableFact {
  readonly kind: 'sync_failing'
  readonly source: 'data_key'
}
export type TimeCheckFact =
  | {
      readonly kind:
        | 'link_not_opened'
        | 'checkin_missing'
        | 'checkin_missing_arrival_day'
        | 'link_missing'
        | 'no_access_point'
      readonly stayId: string
    }
  | {
      readonly kind: 'esti_reminder'
      readonly stayId: string
      readonly guestsNotSubmitted: number
      readonly guestsMissing: boolean
    }
export interface JobStaleFact {
  readonly kind: 'job_stale'
  readonly job: JobName
  readonly minutesSinceSuccess: number
}
/** The door code could not be sent in the booking chat (the chat step gave up on it). */
export interface CodeChatFailedFact {
  readonly kind: 'code_chat_failed'
  readonly stayId: string
}
/** A Beds24 booking that was recorded as ignored (unknown room, other property, owner block). */
export interface BookingIgnoredFact {
  readonly kind: 'booking_ignored'
  readonly bookingId: number
  readonly roomId: number | null
  readonly reason: BookingIgnoredReason
}

/**
 * A near stay whose way in was shown was cancelled, moved or had its dates changed (decision 70; the Beds24 apply).
 * An event: raised once per stay and change, closed by the owner or by the stay's departure.
 */
export interface NearStayChangedFact {
  readonly kind: 'near_stay_changed'
  readonly stayId: string
  readonly change: NearStayChange
}
/**
 * A stay that saw the lockbox code has departed: change the lockbox code (owner question 11, provisional). An event:
 * raised once per stay, closed by the owner.
 */
export interface LockboxCodeChangeFact {
  readonly kind: 'lockbox_code_change'
  readonly stayId: string
}

/** Door codes are paused while a stay arrives soon or a code waits to be removed (door-code-pause-alerts.ts). */
export interface DoorCodesPausedFact {
  readonly kind: 'door_codes_paused'
  readonly staysArrivingSoon: number
  readonly codesToRemove: number
  readonly firstArrivalOn: string | null
}

/** What each source reports. */
export interface AlertFactsBySource {
  readonly reconcile_access: AccessFact
  readonly daily_access: DailyAccessFact
  readonly link_write: LinkFailureSignal
  readonly pull: PullFailedFact
  readonly switchbot_credentials: SwitchBotRefusedFact
  readonly stored_names: NamesUnreadableFact
  readonly time_checks: TimeCheckFact
  readonly job_health: JobStaleFact
  readonly code_chat: CodeChatFailedFact
  readonly beds24_ignored: BookingIgnoredFact
  readonly beds24_changes: NearStayChangedFact
  readonly lockbox: LockboxCodeChangeFact
  readonly door_code_pause: DoorCodesPausedFact
}
export type AlertSourceName = keyof AlertFactsBySource
// Fails to compile when the sources here and the alerts module's ALERT_SOURCES drift apart.
type SourceDrift =
  Exclude<AlertSourceName, AlertSource> | Exclude<AlertSource, AlertSourceName>
const NO_SOURCE_DRIFT: [SourceDrift] extends [never] ? true : never = true
void NO_SOURCE_DRIFT

type LinkFailureFact = LinkFailureSignal & { readonly kind: 'link_not_written' }
type AnyFact =
  | AccessFact
  | DailyAccessFact
  | LinkFailureFact
  | PullFailedFact
  | SwitchBotRefusedFact
  | NamesUnreadableFact
  | TimeCheckFact
  | JobStaleFact
  | CodeChatFailedFact
  | BookingIgnoredFact
  | NearStayChangedFact
  | LockboxCodeChangeFact
  | DoorCodesPausedFact

/**
 * `sync_failing` is shared by several sources, so each of these resolves only its own keys, never another's. The pull
 * owns two: a failure for any cause, and a refused token (its own alert, see the alerts module's build-alert.ts).
 */
const KEYED_SOURCES: Partial<Record<AlertSourceName, readonly string[]>> = {
  pull: [
    dedupeKeyOf({ kind: 'sync_failing', source: 'pull' }),
    dedupeKeyOf({
      kind: 'sync_failing',
      source: 'pull',
      reason: 'unauthorized',
    }),
  ],
  switchbot_credentials: [
    dedupeKeyOf({ kind: 'sync_failing', source: 'switchbot' }),
  ],
  stored_names: [dedupeKeyOf({ kind: 'sync_failing', source: 'data_key' })],
}

/**
 * Kinds the reconciler owns that are about the stay or the settings, not the keypad (no room, no stay times, a window
 * that cannot be built). The owner fixes them in Beds24 or the settings whether or not door codes are paused, so their
 * repeats go on during a pause, and the stay judgement (`judgeStaysOnly`) still raises and resolves them then.
 */
const NOT_KEYPAD_KINDS: ReadonlySet<AlertKind> = new Set<AlertKind>([
  'stay_unassigned',
  'times_not_set',
  'window_invalid',
])
/** The keypad kinds only the door-code steps judge (reconcile and daily keypad checks), and SwitchBot's token alert. */
const DOOR_CODE_KINDS: ReadonlySet<AlertKind> = new Set(
  [...SOURCE_KINDS.reconcile_access, ...SOURCE_KINDS.daily_access].filter(
    (kind) => !NOT_KEYPAD_KINDS.has(kind),
  ),
)
/** The reconciler's kinds that need the keypad: a pause leaves their open alerts as they are. */
export const RECONCILE_KEYPAD_KINDS: readonly AlertKind[] =
  SOURCE_KINDS.reconcile_access.filter((kind) => !NOT_KEYPAD_KINDS.has(kind))
const DOOR_CODE_KEYS: ReadonlySet<string> = new Set(
  KEYED_SOURCES.switchbot_credentials,
)

/**
 * Whether only the door-code steps re-check this alert: while door codes are paused (`DOOR_CODES=off`) nothing
 * resolves or confirms it, so its repeats are held until the pause ends.
 */
export function isDoorCodeAlert(
  alert: Pick<Alert, 'kind' | 'dedupeKey'>,
): boolean {
  return DOOR_CODE_KINDS.has(alert.kind) || DOOR_CODE_KEYS.has(alert.dedupeKey)
}

/** Every `sync_failing` key the pull owns, for a failed pull that must not resolve the other one. */
export const PULL_ALERT_KEYS: readonly string[] = KEYED_SOURCES.pull ?? []

export interface RaiseAlertsDeps {
  readonly db: AppDb
  readonly cipher: FieldCipher
  readonly now: () => Date
  /** The admin origin (from `BETTER_AUTH_URL`), for the link at the end of every alert. */
  readonly adminOrigin: string
  /** `alerts.link_failure_urgent_hours`. */
  readonly linkFailureUrgentHours: number
}

export interface RaiseAlertsOptions {
  /**
   * Kinds this run could not check (key list not read, battery step skipped, diff rolled back): their open alerts
   * are left as they are instead of being resolved.
   */
  readonly uncheckedKinds?: readonly AlertKind[]
  /**
   * Dedupe keys this run could not check (a link skipped because its stay was locked, a stay whose check failed):
   * their open alerts are left as they are, while the other keys of the same kinds are judged as usual.
   */
  readonly uncheckedKeys?: readonly string[]
  /**
   * Keypads that answered a call this run. `device_offline` is judged per device: the open `device_offline` alerts
   * (hub and keypad) of these keypads' apartments are resolved when not reported again; this happens even when
   * `device_offline` is in `uncheckedKinds`, which keeps every other device's alert open.
   */
  readonly answeredDeviceIds?: readonly string[]
}

export interface RaiseAlertsResult {
  readonly created: number
  readonly upgraded: number
  readonly unchanged: number
  readonly resolved: number
  readonly dropped: number
}

type SubjectOutcome =
  | { readonly ok: true; readonly subject: AlertSubject }
  | { readonly ok: false; readonly reason: string }

const subjectOk = (subject: AlertSubject): SubjectOutcome => ({
  ok: true,
  subject,
})
const dropped = (reason: string): SubjectOutcome => ({ ok: false, reason })

/** Per-run reads behind the facts: stays and device apartments, each loaded once. */
interface Loader {
  readonly stay: (stayId: string) => Promise<StayRef | null>
  readonly apartmentOfDevice: (deviceId: string) => Promise<string | null>
}

function createLoader(db: AppDb, cipher: FieldCipher): Loader {
  const stays = new Map<string, Promise<StayRef | null>>()
  let points: ReturnType<typeof listAccessPoints> | null = null
  const loadStay = async (stayId: string): Promise<StayRef | null> => {
    const record = await getStayRecord(db, cipher, stayId)
    if (record === null) return null
    const code = await getApartmentCode(db, record.apartmentId)
    return {
      id: record.id,
      beds24BookingId: record.beds24BookingId,
      apartmentCode: code,
      arrivalOn: record.arrivalOn,
      departureOn: record.departureOn,
    }
  }
  return {
    stay: (stayId) => {
      const known = stays.get(stayId)
      if (known !== undefined) return known
      const loading = loadStay(stayId)
      stays.set(stayId, loading)
      return loading
    },
    apartmentOfDevice: async (deviceId) => {
      points ??= listAccessPoints(db)
      const point = (await points).find(
        (p) => p.providerDeviceId === deviceId && p.apartmentId !== null,
      )
      if (point === undefined) return null
      return getApartmentCode(db, point.apartmentId)
    },
  }
}

async function withStay(
  loader: Loader,
  stayId: string,
  make: (stay: StayRef) => AlertSubject,
): Promise<SubjectOutcome> {
  const stay = await loader.stay(stayId)
  return stay === null ? dropped('stay not found') : subjectOk(make(stay))
}

const validDevice = (deviceId: string): boolean =>
  DEVICE_ID_PATTERN.test(deviceId)

async function deviceSubject(
  fact: DeviceOfflineFact | BatteryLowFact,
  loader: Loader,
): Promise<SubjectOutcome> {
  if (!validDevice(fact.deviceId)) return dropped('device id not valid')
  const apartmentCode = await loader.apartmentOfDevice(fact.deviceId)
  if (apartmentCode === null) return dropped('device not on an apartment')
  return subjectOk(
    fact.kind === 'device_offline'
      ? { kind: fact.kind, apartmentCode, device: fact.device }
      : { kind: fact.kind, apartmentCode, device: 'keypad' },
  )
}

function keypadSubject(
  fact: Extract<AnyFact, { kind: 'device_missing' | 'keypad_nearly_full' }>,
): SubjectOutcome {
  if (!validDevice(fact.deviceId)) return dropped('device id not valid')
  return subjectOk(fact)
}

/** Facts whose subject is a stay plus, for some kinds, a flag or counts. */
function staySubject(
  fact: Extract<AnyFact, { stayId: string }>,
  loader: Loader,
): Promise<SubjectOutcome> {
  return withStay(loader, fact.stayId, (stay): AlertSubject => {
    switch (fact.kind) {
      case 'held_code':
      case 'revoke_unverified':
        return {
          kind: fact.kind,
          stay,
          overlapsAnotherStay: fact.overlapsAnotherStay,
        }
      case 'code_changed':
        return {
          kind: fact.kind,
          stay,
          withinProtectionWindow: fact.withinProtectionWindow,
        }
      case 'near_stay_changed':
        return { kind: fact.kind, stay, change: fact.change }
      case 'link_not_written':
        return { kind: fact.kind, stay, checkInAt: fact.checkInAt }
      case 'esti_reminder':
        return {
          kind: fact.kind,
          stay,
          guestsNotSubmitted: fact.guestsNotSubmitted,
          guestsMissing: fact.guestsMissing,
        }
      default:
        return { kind: fact.kind, stay }
    }
  })
}

async function subjectOf(
  fact: AnyFact,
  loader: Loader,
): Promise<SubjectOutcome> {
  switch (fact.kind) {
    case 'times_not_set':
      return subjectOk({ kind: fact.kind })
    case 'sync_failing':
      return subjectOk({
        kind: fact.kind,
        source: 'source' in fact ? fact.source : 'pull',
        ...('reason' in fact && fact.reason !== undefined
          ? { reason: fact.reason }
          : {}),
      })
    case 'job_stale':
    case 'booking_ignored':
    case 'switchbot_calls_high':
    case 'door_codes_paused':
      return subjectOk(fact)
    case 'device_missing':
    case 'keypad_nearly_full':
      return keypadSubject(fact)
    case 'device_offline':
    case 'battery_low':
      return deviceSubject(fact, loader)
    default:
      return staySubject(fact, loader)
  }
}

function normalize(fact: AlertFactsBySource[AlertSourceName]): AnyFact {
  return 'kind' in fact ? fact : { ...fact, kind: 'link_not_written' }
}

interface FactOutcome {
  /** The dedupe key the fact stands for (kept open even when the fact could not be raised), or null. */
  readonly key: string | null
  readonly raised: RaiseOutcome['kind'] | null
}

async function raiseOne(
  source: AlertSourceName,
  fact: AnyFact,
  loader: Loader,
  deps: RaiseAlertsDeps,
): Promise<FactOutcome> {
  const subject = await subjectOf(fact, loader)
  if (!subject.ok) {
    logInfo('alert_fact_dropped', {
      source,
      kind: fact.kind,
      reason: subject.reason,
    })
    return { key: null, raised: null }
  }
  const now = deps.now()
  const key = dedupeKeyOf(subject.subject)
  const built = buildAlert(subject.subject, {
    now,
    adminOrigin: deps.adminOrigin,
    linkFailureUrgentHours: deps.linkFailureUrgentHours,
  })
  if (!built.ok) {
    // The reason names a field, never its value. The key stays "reported" so a refusal never resolves an alert.
    logInfo('alert_fact_refused', {
      source,
      kind: fact.kind,
      reason: built.error.reason,
    })
    return { key, raised: null }
  }
  const outcome = await raiseAlert(deps.db, built.value, now)
  return { key, raised: outcome.kind }
}

/** The `device_offline` keys (hub and keypad) of the apartments of the keypads that answered. */
async function answeredDeviceKeys(
  deviceIds: readonly string[],
  loader: Loader,
): Promise<readonly string[]> {
  const codes = new Set<string>()
  for (const deviceId of deviceIds) {
    if (!validDevice(deviceId)) continue
    const code = await loader.apartmentOfDevice(deviceId)
    if (code !== null) codes.add(code)
  }
  return [...codes].flatMap((apartmentCode) =>
    KEYPAD_DEVICES.map((device) =>
      dedupeKeyOf({ kind: 'device_offline', apartmentCode, device }),
    ),
  )
}

/** Resolves the open `device_offline` alerts of devices that answered, unless reported or kept this run. */
async function resolveAnsweredDevices(
  source: AlertSourceName,
  kept: ReadonlySet<string>,
  options: RaiseAlertsOptions,
  loader: Loader,
  deps: RaiseAlertsDeps,
): Promise<number> {
  const answered = options.answeredDeviceIds ?? []
  if (!SOURCE_KINDS[source].includes('device_offline') || answered.length === 0)
    return 0
  const keys = await answeredDeviceKeys(answered, loader)
  let resolved = 0
  for (const key of keys.filter((k) => !kept.has(k))) {
    resolved += await resolveAlertsByDedupeKey(deps.db, key, deps.now())
  }
  return resolved
}

async function resolveUnreported(
  source: AlertSourceName,
  reportedKeys: readonly string[],
  options: RaiseAlertsOptions,
  loader: Loader,
  deps: RaiseAlertsDeps,
): Promise<number> {
  const unchecked = options.uncheckedKinds ?? []
  const kinds = SOURCE_KINDS[source].filter((k) => !unchecked.includes(k))
  const kept = [...new Set([...reportedKeys, ...(options.uncheckedKeys ?? [])])]
  const ownKeys = KEYED_SOURCES[source]
  if (ownKeys === undefined) {
    const byKind = await resolveAlertsOfKindsExcept(
      deps.db,
      kinds,
      kept,
      deps.now(),
    )
    const byDevice = await resolveAnsweredDevices(
      source,
      new Set(kept),
      options,
      loader,
      deps,
    )
    return byKind + byDevice
  }
  if (kinds.length === 0) return 0
  let resolved = 0
  for (const key of ownKeys.filter((k) => !kept.includes(k))) {
    resolved += await resolveAlertsByDedupeKey(deps.db, key, deps.now())
  }
  return resolved
}

const countOf = (
  outcomes: readonly FactOutcome[],
  kind: RaiseOutcome['kind'],
): number => outcomes.filter((o) => o.raised === kind).length

/**
 * Raises the alerts for what `source` reports now, then resolves the open alerts of its own kinds it no longer
 * reports (except the kinds and keys `options` marks as not checked this run). Facts that cannot become an alert (stay gone, device id of the wrong shape, a refused subject) are logged
 * by kind and dropped. Raising is one short transaction per alert; no network call happens here.
 */
export async function raiseAlertsFrom<TSource extends AlertSourceName>(
  source: TSource,
  facts: readonly AlertFactsBySource[TSource][],
  deps: RaiseAlertsDeps,
  options: RaiseAlertsOptions = {},
): Promise<RaiseAlertsResult> {
  const loader = createLoader(deps.db, deps.cipher)
  let outcomes: readonly FactOutcome[] = []
  // One at a time: each raise is its own short transaction, and the loader's cache fills as it goes.
  for (const fact of facts) {
    outcomes = [
      ...outcomes,
      await raiseOne(source, normalize(fact), loader, deps),
    ]
  }
  const reportedKeys = [
    ...new Set(outcomes.flatMap((o) => (o.key === null ? [] : [o.key]))),
  ]
  const resolved = await resolveUnreported(
    source,
    reportedKeys,
    options,
    loader,
    deps,
  )
  const result: RaiseAlertsResult = {
    created: countOf(outcomes, 'created'),
    upgraded: countOf(outcomes, 'upgraded'),
    unchanged: countOf(outcomes, 'unchanged'),
    resolved,
    dropped: outcomes.filter((o) => o.raised === null).length,
  }
  logInfo('alerts_raised', { source, ...result })
  return result
}
