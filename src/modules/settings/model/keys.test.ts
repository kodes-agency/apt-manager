// Settings keys: defaults from docs/data-model.md and the ranges each value must stay in.
import { describe, expect, test } from 'vitest'
import { AUDIT_SETTING_KEYS } from '#/modules/audit'
import {
  SETTING_KEYS,
  defaultFor,
  isNullableSetting,
  parseSetting,
  settingSchema,
} from './keys'

test('the audit module list of setting keys is exactly the settings keys', () => {
  expect([...AUDIT_SETTING_KEYS].sort()).toEqual([...SETTING_KEYS].sort())
})

describe('settings keys', () => {
  test.each([
    ['beds24.property_id', 369898],
    ['beds24.virtual_room_ids', [761531]],
    ['access.lead_hours', 48],
    ['access.alert_hours', 24],
    ['access.late_alert_minutes', 15],
    ['access.protect_hours', 48],
    ['access.delete_attempts', 3],
    ['access.pin_length', 6],
    ['access.battery_low_percent', 20],
    ['alerts.repeat_minutes', 10],
    ['alerts.late_booking_delay_minutes', 60],
    ['alerts.link_failure_urgent_hours', 72],
    ['jobs.monitor_grace_minutes', 20],
    ['alerts.link_unopened_hours', 48],
    ['alerts.checkin_missing_hours', 24],
    ['alerts.checkin_missing_urgent_hours', 3],
    ['links.grace_days', 1],
    ['links.cutover_on', ''],
    ['esti.reminder_time', '20:00'],
    ['esti.corrections_in_csv', false],
    ['retention.id_days', 732],
    ['retention.cancelled_grace_days', 7],
    ['retention.problem_days', 90],
    ['checkin.scan_enabled', true],
    ['automation.door_codes_paused', false],
    ['automation.guest_messages_paused', false],
  ] as const)('default of %s', (key, expected) => {
    expect(defaultFor(key)).toEqual(expected)
  })

  test.each([
    'stay.check_in_time',
    'stay.check_out_time',
    'checkin.house_rules',
    'contact.emergency_phone',
  ] as const)('%s has no default', (key) => {
    expect(defaultFor(key)).toBeNull()
  })

  test('every default passes its own schema', () => {
    for (const key of SETTING_KEYS) {
      const value = defaultFor(key)
      if (value !== null) {
        expect(settingSchema(key).safeParse(value).success, key).toBe(true)
      }
    }
  })

  test.each([
    ['stay.check_in_time', '15:00', true],
    ['stay.check_in_time', '24:00', false],
    ['stay.check_in_time', '9:00', false],
    ['access.battery_low_percent', 4, false],
    ['access.battery_low_percent', 5, true],
    ['access.battery_low_percent', 50, true],
    ['access.battery_low_percent', 51, false],
    ['access.battery_low_percent', 20.5, false],
    ['access.battery_low_percent', null, false],
    ['access.pin_length', 5, false],
    ['access.pin_length', 6, true],
    ['access.pin_length', 12, true],
    ['access.pin_length', 13, false],
    ['access.lead_hours', -1, false],
    ['access.lead_hours', 0, true],
    ['access.lead_hours', 1.5, false],
    ['alerts.repeat_minutes', 1, false],
    ['alerts.repeat_minutes', 9, false],
    ['alerts.repeat_minutes', 10, true],
    ['alerts.repeat_minutes', 15, true],
    ['alerts.repeat_minutes', 16, false],
    ['alerts.repeat_minutes', 12.5, false],
    ['contact.emergency_phone', '+359 88 123 4567', true],
    ['contact.emergency_phone', '0888123456', true],
    ['contact.emergency_phone', '+1 (555) 010-9999', true],
    ['contact.emergency_phone', '12345', false],
    ['contact.emergency_phone', '+1234567890123456', false],
    ['contact.emergency_phone', '      ', false],
    ['contact.emergency_phone', 'call Ivan', false],
    ['contact.emergency_phone', '+359 88 123 4567; rm', false],
    ['contact.emergency_phone', '', false],
    ['contact.emergency_phone', null, true],
    ['stay.check_in_time', null, false],
    ['access.lead_hours', null, false],
    ['access.lead_hours', 720, true],
    ['access.lead_hours', 721, false],
    ['access.lead_hours', 9007199254740991, false],
    ['access.alert_hours', 721, false],
    ['access.protect_hours', 721, false],
    ['access.late_alert_minutes', 1441, false],
    ['access.delete_attempts', 21, false],
    ['alerts.late_booking_delay_minutes', 1441, false],
    ['alerts.link_failure_urgent_hours', 721, false],
    ['alerts.link_unopened_hours', 721, false],
    ['alerts.checkin_missing_hours', 721, false],
    ['alerts.checkin_missing_urgent_hours', 721, false],
    ['jobs.monitor_grace_minutes', 1441, false],
    ['links.grace_days', 31, false],
    ['links.grace_days', 30, true],
    // A value stored before the default became 732 stays valid (decision 88: the period can still change).
    ['retention.id_days', 730, true],
    ['retention.id_days', 3650, true],
    ['retention.id_days', 3651, false],
    ['retention.cancelled_grace_days', 0, true],
    ['retention.cancelled_grace_days', 3651, false],
    ['retention.problem_days', 3651, false],
    ['beds24.property_id', 0, false],
    ['beds24.property_id', 10 ** 10, false],
    ['beds24.virtual_room_ids', [10 ** 10], false],
    ['stay.check_out_time', '23:59', true],
    ['stay.check_out_time', '12:60', false],
    ['esti.reminder_time', '7:30', false],
    ['access.delete_attempts', 0, false],
    ['links.cutover_on', '2026-12-15', true],
    ['links.cutover_on', '', true],
    ['links.cutover_on', '2026-02-30', false],
    ['links.cutover_on', '15.12.2026', false],
    ['links.cutover_on', '2028-02-29', true],
    ['links.cutover_on', '2027-02-29', false],
    ['beds24.virtual_room_ids', [], true],
    [
      'beds24.virtual_room_ids',
      Array.from({ length: 20 }, (_, i) => i + 1),
      true,
    ],
    [
      'beds24.virtual_room_ids',
      Array.from({ length: 21 }, (_, i) => i + 1),
      false,
    ],
    ['beds24.virtual_room_ids', ['x'], false],
    ['esti.corrections_in_csv', 'yes', false],
    ['retention.id_days', 0, false],
    ['retention.problem_days', 0, false],
  ] as const)('%s = %j valid: %s', (key, value, valid) => {
    expect(settingSchema(key).safeParse(value).success).toBe(valid)
  })

  test.each([
    ['blank English', { en: '   ', bg: 'x' }],
    ['blank Bulgarian', { en: 'x', bg: ' \n ' }],
    ['both blank', { en: '   ', bg: ' ' }],
  ])('house rules refuse %s text', (_label, text) => {
    expect(
      settingSchema('checkin.house_rules').safeParse({ version: 1, text })
        .success,
    ).toBe(false)
  })

  test('house rules keep the text as typed (no trimming)', () => {
    const parsed = settingSchema('checkin.house_rules').safeParse({
      version: 1,
      text: { en: ' a ', bg: ' b ' },
    })
    expect(parsed.success && parsed.data.text).toEqual({ en: ' a ', bg: ' b ' })
  })

  test('house rules need a version, and both languages', () => {
    const schema = settingSchema('checkin.house_rules')
    expect(
      schema.safeParse({
        version: 1,
        text: { en: 'No pets', bg: 'Без animals' },
      }).success,
    ).toBe(true)
    expect(
      schema.safeParse({ version: 1, text: { en: 'No pets' } }).success,
    ).toBe(false)
    expect(
      schema.safeParse({ version: 0, text: { en: 'a', bg: 'b' } }).success,
    ).toBe(false)
    expect(
      schema.safeParse({ version: 1, text: { en: '', bg: 'b' } }).success,
    ).toBe(false)
  })
})

describe('nullable keys', () => {
  test('only the emergency phone can be cleared', () => {
    expect(SETTING_KEYS.filter((key) => isNullableSetting(key))).toEqual([
      'contact.emergency_phone',
    ])
  })
})

describe('value types', () => {
  test('only keys without a default can read back as null', () => {
    const withDefault: number = defaultFor('access.lead_hours')
    const without: string | null = defaultFor('stay.check_in_time')
    expect(withDefault).toBe(48)
    expect(without).toBeNull()
    // @ts-expect-error a key with a default is never null
    const bad: null = defaultFor('access.lead_hours')
    expect(bad).toBe(48)
    const phone: string | null = defaultFor('contact.emergency_phone')
    expect(phone).toBeNull()
  })
})

describe('parseSetting', () => {
  test('returns the parsed value for a valid one', () => {
    expect(parseSetting('access.lead_hours', 12)).toEqual({
      ok: true,
      value: 12,
    })
  })

  test('accepts null for the emergency phone, and gives null back', () => {
    expect(parseSetting('contact.emergency_phone', null)).toEqual({
      ok: true,
      value: null,
    })
  })

  test('trims the emergency phone', () => {
    expect(
      parseSetting('contact.emergency_phone', ' +359 88 123 4567 '),
    ).toEqual({ ok: true, value: '+359 88 123 4567' })
  })

  test('names where the value went wrong, never the value', () => {
    const result = parseSetting('contact.emergency_phone', 'call Ivan Petrov')
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.length).toBeGreaterThan(0)
      expect(result.error.join(' ')).not.toContain('Ivan')
    }
  })
})
