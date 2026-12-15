// The closed lists audit details are checked against. A regex is not a closed set (a lower-case name fits one), so
// every code in an audit row is a member of a list here, or has a shape as tight as an apartment code.
//
// The lists whose owner is another module are literal copies, because those modules import audit and audit cannot
// import them back. Tests guard the copies: `code-lists.test.ts` (access, guest-links) and the settings tests (keys).

/** An apartment code as the seed has them: `A10`, `A11`. A name, a number or a token does not fit. */
export { APARTMENT_CODE_PATTERN } from '#/shared/ids'

/** `ACCESS_GRANT_REVOKE_REASONS` of the access module. */
export const GRANT_REVOKE_REASONS = [
  'cancelled',
  'dates_changed',
  'room_changed',
  'no_show',
  'new_code',
  'owner',
] as const

/** `GUEST_LINK_REVOKE_REASONS` of the guest-links module. */
export const LINK_REVOKE_REASONS = ['rotated', 'cancelled'] as const

/** `ALERT_KINDS` of the alerts module (`alert_resolved` names the kind it resolved). */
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

/** The scopes of `guest_data_erased`. */
export const ERASE_SCOPES = ['owner_request', 'retention'] as const

/** The two times a stay can override. */
export const OVERRIDDEN_TIMES = ['check_in', 'check_out'] as const

// Field names of what an edit changed, never the old or new value. One list per entity: a field of one entity is
// refused for another.
export const GUEST_FIELDS = [
  'first_name',
  'middle_name',
  'last_name',
  'birth_date',
  'sex',
  'citizenship',
  'egn',
  'document_type',
  'document_number',
  'document_country',
  'document_issued_on',
  'citizenship_group',
  'arrival_on',
  'departure_on',
] as const

export const ACCESS_POINT_FIELDS = [
  'apartment_id',
  'name',
  'label',
  'kind',
  'method',
  'provider',
  'provider_device_id',
  'static_code',
  'instructions',
  'guide_id',
  'role',
  'show_from',
  'active',
  'sort_order',
] as const

/** What a guide edit can change (`guide_changed`); `blocks` covers adding, editing, moving and deleting blocks. */
export const GUIDE_FIELDS = [
  'title',
  'category',
  'apartment_id',
  'visibility',
  'sort_order',
  'blocks',
] as const

export const APARTMENT_FIELDS = [
  'code',
  'name',
  'beds24_room_id',
  'floor',
  'esti_place_uin',
  'esti_avg_night_price',
  'wifi',
  'sort_order',
] as const

/** `SETTING_KEYS` of the settings module (guarded by a test there). */
export const AUDIT_SETTING_KEYS = [
  'beds24.property_id',
  'beds24.virtual_room_ids',
  'stay.check_in_time',
  'stay.check_out_time',
  'access.lead_hours',
  'access.alert_hours',
  'access.late_alert_minutes',
  'access.protect_hours',
  'access.delete_attempts',
  'access.pin_length',
  'access.battery_low_percent',
  'alerts.repeat_minutes',
  'alerts.late_booking_delay_minutes',
  'alerts.link_failure_urgent_hours',
  'jobs.monitor_grace_minutes',
  'alerts.link_unopened_hours',
  'alerts.checkin_missing_hours',
  'alerts.checkin_missing_urgent_hours',
  'links.grace_days',
  'links.cutover_on',
  'esti.reminder_time',
  'esti.corrections_in_csv',
  'retention.id_days',
  'retention.cancelled_grace_days',
  'retention.problem_days',
  'checkin.scan_enabled',
  'automation.door_codes_paused',
  'automation.guest_messages_paused',
  'contact.emergency_phone',
  'checkin.house_rules',
] as const
export type AuditSettingKey = (typeof AUDIT_SETTING_KEYS)[number]

/**
 * What a test alert did on one channel (`test_alert_sent`): sent, not set up, or `failed_` plus the alerts module's
 * `NOTIFY_ERROR_KINDS` (a copy, guarded in code-lists.test.ts). Never the vendor's error text.
 */
export const TEST_ALERT_OUTCOMES = [
  'sent',
  'not_set_up',
  'failed_network',
  'failed_rate_limited',
  'failed_unauthorized',
  'failed_rejected',
  'failed_unknown',
] as const

/** The fixed subject ids of the `integration` audit subject type. */
export const AUDIT_INTEGRATIONS = ['alert_channels'] as const

/** `PROBLEM_CATEGORIES` of the problems module (`problem_resolved` names the report's category). */
export const PROBLEM_CATEGORIES = [
  'door_access',
  'heating_cooling',
  'water',
  'electricity',
  'wifi',
  'appliance',
  'cleanliness',
  'other',
] as const
