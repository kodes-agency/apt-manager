// The fixed code lists of the alerts module. schema.ts builds its CHECK constraints from them, and the rules and
// pages read them from here, so a list lives once and the pure door can share it without loading Drizzle.

export const ALERT_SEVERITIES = ['urgent', 'normal'] as const
// Every kind of alert the app can raise. The catalogue with severities and texts is in alert-kinds.ts.
export const ALERT_KINDS = [
  'link_not_written',
  'link_not_opened',
  'checkin_missing',
  'checkin_missing_arrival_day',
  'code_unconfirmed',
  'code_failed',
  'code_not_working',
  'code_changed',
  'held_code',
  'revoke_unverified',
  'near_stay_changed',
  'stay_unassigned',
  'problem_report',
  'device_offline',
  'battery_low',
  'keypad_nearly_full',
  'switchbot_calls_high',
  'sync_failing',
  'job_stale',
  'esti_reminder',
  'lockbox_code_change',
  // Nothing raises `unknown_room` since `booking_ignored` (decision 120); it stays for the DB CHECK and old rows.
  'unknown_room',
  'times_not_set',
  'window_invalid',
  'pin_unavailable',
  'device_missing',
  'code_chat_failed',
  'booking_ignored',
  'link_missing',
  'no_access_point',
  'door_codes_paused',
] as const
// What an alert can be about (the table the subject id points into, or a fixed name for jobs and integrations).
export const ALERT_SUBJECT_TYPES = [
  'stay',
  'problem_report',
  'apartment',
  'integration',
  'job',
  'room',
  'booking',
] as const
