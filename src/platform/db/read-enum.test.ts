import { describe, expect, test } from 'vitest'
import { enumOrNull, readEnum, readEnumOrNull } from './read-enum'

const COLORS = ['red', 'green'] as const

describe('readEnum', () => {
  test('returns a stored value that is on the list', () => {
    expect(readEnum(COLORS, 'green', 'paint.color')).toBe('green')
  })

  test('names the column, never the stored value, when it is not on the list', () => {
    expect(() => readEnum(COLORS, 'purple-secret', 'paint.color')).toThrow(
      'paint.color holds a value the app cannot read',
    )
    expect(() => readEnum(COLORS, 'purple-secret', 'paint.color')).not.toThrow(
      /purple-secret/,
    )
  })

  test('refuses null, like a NOT NULL column that came back empty', () => {
    expect(() => readEnum(COLORS, null, 'paint.color')).toThrow(/paint.color/)
  })
})

describe('readEnumOrNull', () => {
  test('passes null through and checks everything else', () => {
    expect(readEnumOrNull(COLORS, null, 'paint.color')).toBeNull()
    expect(readEnumOrNull(COLORS, 'red', 'paint.color')).toBe('red')
    expect(() => readEnumOrNull(COLORS, 'blue', 'paint.color')).toThrow(
      /paint.color/,
    )
  })
})

describe('enumOrNull', () => {
  test('gives null for a value that is not on the list, without throwing', () => {
    expect(enumOrNull(COLORS, 'blue')).toBeNull()
    expect(enumOrNull(COLORS, 'red')).toBe('red')
  })
})
