import { describe, expect, test } from 'vitest'
import { parseAccessPointInput } from './point-input'

const DOOR = {
  apartmentId: null,
  name: 'Apartment door',
  kind: 'apartment_door',
  method: 'provider_code',
  providerDeviceId: 'AABBCCDDEE10',
  instructions: null,
  role: 'primary',
  showFrom: 'after_check_in',
  active: true,
  sortOrder: 10,
}

describe('parseAccessPointInput: the Bulgarian name', () => {
  test('a Bulgarian name is stored as a label next to the name', () => {
    const parsed = parseAccessPointInput(
      { ...DOOR, nameBg: '  Врата на апартамента ' },
      { isNew: true },
    )

    expect(parsed.ok && parsed.value.label).toEqual({
      en: 'Apartment door',
      bg: 'Врата на апартамента',
    })
  })

  test('left out or empty, there is no label', () => {
    const without = parseAccessPointInput(DOOR, { isNew: true })
    const empty = parseAccessPointInput(
      { ...DOOR, nameBg: ' ' },
      { isNew: true },
    )

    expect(without.ok && without.value.label).toBeNull()
    expect(empty.ok && empty.value.label).toBeNull()
  })

  test('a Bulgarian name longer than a name may be is refused on its field', () => {
    const parsed = parseAccessPointInput(
      { ...DOOR, nameBg: 'а'.repeat(81) },
      { isNew: true },
    )

    expect(parsed.ok).toBe(false)
    expect(!parsed.ok && parsed.error.map((i) => i.field)).toEqual(['nameBg'])
  })
})
