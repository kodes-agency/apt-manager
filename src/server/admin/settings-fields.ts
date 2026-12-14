// How each owner-editable settings key looks on the settings page: its group, label, input kind, and the plain
// conversion between the form's text and the value the key's schema checks. Pure. The table is typed over every key
// except the house rules (their own editor), so a new key without an entry fails to compile; the schema in
// src/modules/settings stays the only judge of what is valid.
import type { SettingKey } from '#/modules/settings'

export type EditableKey = Exclude<SettingKey, 'checkin.house_rules'>
export type FieldInput =
  'number' | 'time' | 'day' | 'ids' | 'phone' | 'checkbox'

export const SETTING_GROUPS = [
  {
    id: 'stay',
    title: 'Stay times and guest links',
    intro:
      'The check-in and check-out times are required: without them no door code can be planned.',
  },
  {
    id: 'access',
    title: 'Door codes',
    intro: 'When codes are made and how long a shown code is protected.',
  },
  {
    id: 'alerts',
    title: 'Alerts',
    intro: 'When the app speaks up, and how often an urgent alert repeats.',
  },
  {
    id: 'beds24',
    title: 'Beds24',
    intro: 'Which property and virtual rooms the bookings come from.',
  },
  {
    id: 'esti',
    title: 'ЕСТИ',
    intro: 'The evening reminder and how corrections are handled.',
  },
  {
    id: 'guests',
    title: 'Guest check-in',
    intro: 'What guests see and who they can call.',
  },
  {
    id: 'retention',
    title: 'Keeping data',
    intro: 'How long data stays before the nightly purge removes it.',
  },
  {
    id: 'pauses',
    title: 'Pauses',
    intro:
      'Stop an automation on purpose, for keypad work or a chat problem. A pause changes no code: a code already on a keypad keeps opening the door. The header says what is paused.',
  },
] as const

export type SettingGroupId = (typeof SETTING_GROUPS)[number]['id']

export interface FieldSpec {
  readonly group: SettingGroupId
  readonly label: string
  readonly hint?: string
  readonly input: FieldInput
  readonly unit?: string
}

export const FIELD_SPECS: Readonly<Record<EditableKey, FieldSpec>> = {
  'stay.check_in_time': {
    group: 'stay',
    label: 'Check-in time',
    hint: 'Sofia time, 24-hour, like 15:00.',
    input: 'time',
  },
  'stay.check_out_time': {
    group: 'stay',
    label: 'Check-out time',
    hint: 'Sofia time, 24-hour, like 11:00.',
    input: 'time',
  },
  'links.cutover_on': {
    group: 'stay',
    label: 'Write guest links from',
    hint: 'A date, like 2027-01-15. Empty means no links are written to Beds24 yet.',
    input: 'day',
  },
  'links.grace_days': {
    group: 'stay',
    label: 'Link stays open after departure',
    input: 'number',
    unit: 'days',
  },
  'access.lead_hours': {
    group: 'access',
    label: 'Create the code before arrival',
    input: 'number',
    unit: 'hours',
  },
  'access.alert_hours': {
    group: 'access',
    label: 'Alert if the code is unconfirmed before arrival',
    input: 'number',
    unit: 'hours',
  },
  'access.late_alert_minutes': {
    group: 'access',
    label: 'Alert if a new code is unconfirmed after',
    input: 'number',
    unit: 'minutes',
  },
  'access.protect_hours': {
    group: 'access',
    label: 'Protect a shown code before arrival',
    hint: 'A change this close to arrival holds the code and alerts you.',
    input: 'number',
    unit: 'hours',
  },
  'access.delete_attempts': {
    group: 'access',
    label: 'Tries to delete a code',
    input: 'number',
  },
  'access.pin_length': {
    group: 'access',
    label: 'PIN length',
    hint: 'SwitchBot allows 6 to 12 digits.',
    input: 'number',
    unit: 'digits',
  },
  'access.battery_low_percent': {
    group: 'access',
    label: 'Alert on a low keypad battery at',
    hint: 'Checked each night for doors with an arrival in the next 3 days. 5 to 50.',
    input: 'number',
    unit: '%',
  },
  'alerts.repeat_minutes': {
    group: 'alerts',
    label: 'Repeat an urgent alert every',
    hint: '10 to 15 minutes.',
    input: 'number',
    unit: 'minutes',
  },
  'alerts.late_booking_delay_minutes': {
    group: 'alerts',
    label: 'Late booking: wait after the link is written',
    input: 'number',
    unit: 'minutes',
  },
  'alerts.link_failure_urgent_hours': {
    group: 'alerts',
    label: 'Link not written: urgent when arrival is within',
    input: 'number',
    unit: 'hours',
  },
  'alerts.link_unopened_hours': {
    group: 'alerts',
    label: 'Link not opened: alert before arrival',
    input: 'number',
    unit: 'hours',
  },
  'alerts.checkin_missing_hours': {
    group: 'alerts',
    label: 'Check-in not complete: alert before arrival',
    input: 'number',
    unit: 'hours',
  },
  'alerts.checkin_missing_urgent_hours': {
    group: 'alerts',
    label: 'Check-in not complete: urgent before check-in time',
    input: 'number',
    unit: 'hours',
  },
  'jobs.monitor_grace_minutes': {
    group: 'alerts',
    label: 'A job counts as stale after its interval plus',
    input: 'number',
    unit: 'minutes',
  },
  'beds24.property_id': {
    group: 'beds24',
    label: 'Property id',
    input: 'number',
  },
  'beds24.virtual_room_ids': {
    group: 'beds24',
    label: 'Virtual room ids',
    hint: 'Separate several with commas.',
    input: 'ids',
  },
  'esti.reminder_time': {
    group: 'esti',
    label: 'Reminder on the arrival day',
    hint: 'Sofia time, like 20:00.',
    input: 'time',
  },
  'esti.corrections_in_csv': {
    group: 'esti',
    label: 'Put corrections (UPD and DEL) in the CSV',
    hint: 'Leave off until ЕСТИ confirms how it matches them. Until then corrections are listed to do by hand.',
    input: 'checkbox',
  },
  'checkin.scan_enabled': {
    group: 'guests',
    label: 'Let guests scan their ID with the camera',
    input: 'checkbox',
  },
  'contact.emergency_phone': {
    group: 'guests',
    label: 'Night contact phone',
    hint: 'Shown on the "Code not working?" screen. Empty hides it.',
    input: 'phone',
  },
  'retention.id_days': {
    group: 'retention',
    label: 'Identity data after departure',
    input: 'number',
    unit: 'days',
  },
  'retention.cancelled_grace_days': {
    group: 'retention',
    label: 'Cancelled stays: grace before erasing',
    input: 'number',
    unit: 'days',
  },
  'retention.problem_days': {
    group: 'retention',
    label: 'Problem reports',
    input: 'number',
    unit: 'days',
  },
  'automation.door_codes_paused': {
    group: 'pauses',
    label: 'Pause door codes',
    hint: 'No code is made, changed or deleted on the keypads, and the daily keypad checks stop. Untick to resume: the next run brings the keypads in line.',
    input: 'checkbox',
  },
  'automation.guest_messages_paused': {
    group: 'pauses',
    label: 'Pause guest messages in the booking chat',
    hint: 'The app holds door codes and check-in links it sends in chat. Messages sent independently by Beds24 are unaffected.',
    input: 'checkbox',
  },
}

export const EDITABLE_KEYS: readonly EditableKey[] = Object.keys(
  FIELD_SPECS,
).filter((key): key is EditableKey => Object.hasOwn(FIELD_SPECS, key))

export function isEditableKey(value: string): value is EditableKey {
  return Object.hasOwn(FIELD_SPECS, value)
}

export type FormValue = string | boolean

/** The value as the form shows it. An unset key (no default) shows empty. */
export function toFormValue(key: EditableKey, value: unknown): FormValue {
  const { input } = FIELD_SPECS[key]
  if (input === 'checkbox') return value === true
  if (value === null || value === undefined) return ''
  if (Array.isArray(value)) return value.join(', ')
  return String(value)
}

const WHOLE_NUMBER = /^[0-9]+$/

/**
 * The form's text as the value to hand to the key's schema. Text that is not a number stays text, so the schema
 * refuses it with its own message; nothing is guessed here.
 */
export function fromFormValue(key: EditableKey, raw: FormValue): unknown {
  const { input } = FIELD_SPECS[key]
  if (input === 'checkbox') return raw === true
  const text = typeof raw === 'string' ? raw.trim() : ''
  if (input === 'number') return WHOLE_NUMBER.test(text) ? Number(text) : text
  if (input === 'ids') {
    const parts = text.split(/[\s,]+/).filter((part) => part !== '')
    return parts.map((part) => (WHOLE_NUMBER.test(part) ? Number(part) : part))
  }
  if (input === 'phone') return text === '' ? null : text
  return text
}
