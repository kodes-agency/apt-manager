// What the owner may do with an alert, in one place for the alerts page and the stay page.
//
// Most alerts are owned by a check (a source) that resolves them once the cause is gone; resolving one by hand would
// only raise it again on the next run, so it "clears by itself when fixed". Event kinds (a guest pressed "Code not
// working?", a code changed near arrival, a problem report, ...) are never reported again, so nothing would ever close
// them: the owner resolves them, or the stay's departure does.
//
// Acknowledging stops the repeats of a mode-1 alert. A mode-2 alert repeats until it is resolved, so an acknowledge
// button would do nothing, and an alert that does not repeat has nothing to stop.
import type { AlertKind, RepeatMode } from './alert-kinds'
import { ALERT_KINDS } from './code-lists'

/** The checks that raise alerts and resolve them when they stop reporting them (see raise-alerts.ts in flows). */
export const ALERT_SOURCES = [
  'reconcile_access',
  'daily_access',
  'link_write',
  'pull',
  'switchbot_credentials',
  'stored_names',
  'time_checks',
  'job_health',
  'code_chat',
  'beds24_ignored',
  'beds24_changes',
  'lockbox',
  'door_code_pause',
] as const
export type AlertSource = (typeof ALERT_SOURCES)[number]

/**
 * The kinds each source owns: their open alerts are resolved when the source no longer reports them. Event kinds
 * (`code_changed`) are not listed: nothing reports them again, so absence says nothing.
 */
export const SOURCE_KINDS: Readonly<Record<AlertSource, readonly AlertKind[]>> =
  {
    reconcile_access: [
      'stay_unassigned',
      'times_not_set',
      'window_invalid',
      'code_unconfirmed',
      'code_failed',
      'held_code',
      'revoke_unverified',
      'pin_unavailable',
      'device_missing',
      'device_offline',
      'switchbot_calls_high',
    ],
    daily_access: ['keypad_nearly_full', 'battery_low'],
    link_write: ['link_not_written'],
    pull: ['sync_failing'],
    switchbot_credentials: ['sync_failing'],
    stored_names: ['sync_failing'],
    time_checks: [
      'link_not_opened',
      'checkin_missing',
      'checkin_missing_arrival_day',
      'link_missing',
      'no_access_point',
      'esti_reminder',
    ],
    job_health: ['job_stale'],
    code_chat: ['code_chat_failed'],
    // Derived each run from the recorded Beds24 events, so absence means the booking is no longer ignored.
    beds24_ignored: ['booking_ignored'],
    // Event kinds: never reported again, so these sources resolve nothing (the owner or the departure does).
    beds24_changes: [],
    lockbox: [],
    // Raised while door codes are paused and a guest arrives or a code should go; resolved when the pause ends.
    door_code_pause: ['door_codes_paused'],
  }

const OWNED: ReadonlySet<AlertKind> = new Set(
  Object.values(SOURCE_KINDS).flat(),
)

/** The kinds no check resolves: the owner may resolve them, and a stay's departure does. */
export const OWNER_RESOLVABLE_KINDS: readonly AlertKind[] = ALERT_KINDS.filter(
  (kind) => !OWNED.has(kind),
)

export function isOwnerResolvable(kind: AlertKind): boolean {
  return OWNER_RESOLVABLE_KINDS.includes(kind)
}

/** The parts of a stored alert the owner's buttons depend on. */
export interface OwnerActionAlert {
  readonly kind: AlertKind
  readonly repeats: RepeatMode
  readonly acknowledgedAt: Date | null
  readonly resolvedAt: Date | null
}

export interface OwnerActions {
  readonly canAcknowledge: boolean
  readonly canResolve: boolean
  /** Mode 2: the alert keeps repeating until it is resolved, whatever the owner acknowledges. */
  readonly repeatsUntilResolved: boolean
}

export function ownerActionsFor(alert: OwnerActionAlert): OwnerActions {
  const isOpen = alert.resolvedAt === null
  return {
    canAcknowledge:
      isOpen && alert.repeats === 1 && alert.acknowledgedAt === null,
    canResolve: isOpen && isOwnerResolvable(alert.kind),
    repeatsUntilResolved: isOpen && alert.repeats === 2,
  }
}
