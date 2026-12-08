import { describe, expect, test } from 'vitest'
import { SETTING_KEYS } from '#/modules/settings'
import {
  EDITABLE_KEYS,
  FIELD_SPECS,
  SETTING_GROUPS,
  fromFormValue,
  toFormValue,
} from './settings-fields'

describe('the settings form table', () => {
  test('covers every settings key except the house rules, in a known group', () => {
    expect([...EDITABLE_KEYS].sort()).toEqual(
      SETTING_KEYS.filter((key) => key !== 'checkin.house_rules').sort(),
    )
    const groups = new Set<string>(SETTING_GROUPS.map((g) => g.id))
    for (const key of EDITABLE_KEYS) {
      expect(groups.has(FIELD_SPECS[key].group)).toBe(true)
    }
  })
})

describe('form conversion', () => {
  test('numbers become numbers, other text stays text for the schema to refuse', () => {
    expect(fromFormValue('access.lead_hours', ' 48 ')).toBe(48)
    expect(fromFormValue('access.lead_hours', '4x')).toBe('4x')
    expect(fromFormValue('access.lead_hours', '')).toBe('')
  })

  test('room ids split on commas and spaces', () => {
    expect(
      fromFormValue('beds24.virtual_room_ids', '761531, 761532 761533'),
    ).toEqual([761531, 761532, 761533])
    expect(toFormValue('beds24.virtual_room_ids', [761531, 761532])).toBe(
      '761531, 761532',
    )
  })

  test('an empty phone clears the key, and an unset time shows empty', () => {
    expect(fromFormValue('contact.emergency_phone', '  ')).toBeNull()
    expect(fromFormValue('contact.emergency_phone', ' +359 88 123 4567 ')).toBe(
      '+359 88 123 4567',
    )
    expect(toFormValue('stay.check_in_time', null)).toBe('')
    expect(toFormValue('contact.emergency_phone', null)).toBe('')
  })

  test('checkboxes are booleans', () => {
    expect(fromFormValue('esti.corrections_in_csv', true)).toBe(true)
    expect(toFormValue('checkin.scan_enabled', true)).toBe(true)
  })
})
