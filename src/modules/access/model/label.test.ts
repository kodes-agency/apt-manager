import { describe, expect, test } from 'vitest'
import { accessPointTitle, labelOf } from './label'

describe('accessPointTitle', () => {
  const door = { name: 'Apartment door', label: null }
  const labelled = {
    name: 'Apartment door',
    label: { en: 'Apartment door', bg: 'Врата на апартамента' },
  }

  test('a Bulgarian page shows the Bulgarian name', () => {
    expect(accessPointTitle(labelled, 'bg')).toBe('Врата на апартамента')
  })

  test('an English page shows the English name', () => {
    expect(accessPointTitle(labelled, 'en')).toBe('Apartment door')
  })

  test('without a label both languages show the name', () => {
    expect(accessPointTitle(door, 'bg')).toBe('Apartment door')
    expect(accessPointTitle(door, 'en')).toBe('Apartment door')
  })

  test('an empty translation falls back to the name', () => {
    const half = { name: 'Gate', label: { en: 'Gate', bg: '' } }
    expect(accessPointTitle(half, 'bg')).toBe('Gate')
  })
})

describe('labelOf', () => {
  test('a Bulgarian name makes a label with the name as its English', () => {
    expect(labelOf('Apartment door', 'Врата')).toEqual({
      en: 'Apartment door',
      bg: 'Врата',
    })
  })

  test('no Bulgarian name, or only spaces, is no label', () => {
    expect(labelOf('Apartment door', undefined)).toBeNull()
    expect(labelOf('Apartment door', '   ')).toBeNull()
  })
})
