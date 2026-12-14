// The alert catalogue: every kind with its default severity and repeat mode. Some kinds change with the situation
// (a near arrival, an overlapping stay); build-alert.ts applies those cases. The list of kinds itself lives in the
// table's schema.ts, which also checks it in the database.
import { ALERT_KINDS } from './code-lists'
import type { ALERT_SEVERITIES } from './code-lists'

export { ALERT_KINDS }

export type AlertKind = (typeof ALERT_KINDS)[number]
export type AlertSeverity = (typeof ALERT_SEVERITIES)[number]

/** 0 = no repeat, 1 = until acknowledged or resolved, 2 = until resolved (acknowledging does not stop it). */
export type RepeatMode = 0 | 1 | 2

export interface KindDefaults {
  readonly severity: AlertSeverity
  readonly repeats: RepeatMode
}

const URGENT_ONCE: KindDefaults = { severity: 'urgent', repeats: 0 }
const URGENT_WAY_IN: KindDefaults = { severity: 'urgent', repeats: 1 }
const NORMAL: KindDefaults = { severity: 'normal', repeats: 0 }

export const ALERT_CATALOGUE: Readonly<Record<AlertKind, KindDefaults>> = {
  link_not_written: NORMAL, // urgent when the arrival is near
  link_not_opened: NORMAL,
  checkin_missing: NORMAL,
  checkin_missing_arrival_day: URGENT_WAY_IN,
  code_unconfirmed: URGENT_WAY_IN,
  code_failed: URGENT_WAY_IN,
  code_not_working: URGENT_WAY_IN,
  code_changed: NORMAL, // urgent inside the protection window
  held_code: URGENT_ONCE, // repeats until resolved when it overlaps another stay
  revoke_unverified: NORMAL, // urgent and repeating when it overlaps another stay
  near_stay_changed: URGENT_ONCE,
  stay_unassigned: URGENT_ONCE,
  problem_report: URGENT_ONCE,
  device_offline: URGENT_ONCE,
  battery_low: NORMAL,
  keypad_nearly_full: NORMAL,
  switchbot_calls_high: NORMAL,
  sync_failing: URGENT_ONCE, // new bookings and guest links stop while it lasts
  job_stale: NORMAL,
  esti_reminder: NORMAL,
  lockbox_code_change: NORMAL,
  // Not raised any more (decision 120, `booking_ignored`); kept for old rows.
  unknown_room: NORMAL,
  // Access cannot make or place a code: the guest's way in is at risk, so these ask for an acknowledgement.
  times_not_set: URGENT_WAY_IN,
  window_invalid: URGENT_WAY_IN,
  pin_unavailable: URGENT_WAY_IN,
  device_missing: URGENT_ONCE,
  code_chat_failed: NORMAL,
  booking_ignored: NORMAL,
  // A stay arrives soon and the guest has no link, or no way in: the owner must act before the guest does.
  link_missing: URGENT_WAY_IN,
  no_access_point: URGENT_WAY_IN,
  // Door codes are paused while a guest arrives or a code should go: a forgotten pause must not stay silent.
  door_codes_paused: URGENT_WAY_IN,
}
