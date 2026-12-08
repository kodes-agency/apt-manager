import { describe, expect, test } from 'vitest'
import {
  APARTMENT_CODE_PATTERN,
  SHORT_ID_PATTERN,
  isRowId,
  newId,
  stayShortId,
} from './ids'

describe('isRowId', () => {
  test('accepts ids from newId', () => {
    expect(isRowId(newId())).toBe(true)
  })

  test.each([
    '',
    'Ivanov',
    '8503070001',
    '0190f3c2-7d4e-4a1b-8c2d-123456789abc', // version 4, not 7
    '0190F3C2-7D4E-7A1B-8C2D-123456789ABC', // upper case
    'a'.repeat(64),
  ])('rejects %j', (value) => {
    expect(isRowId(value)).toBe(false)
  })

  test.each([null, undefined, 42, {}])('rejects the non-string %j', (value) => {
    expect(isRowId(value)).toBe(false)
  })
})

describe('stayShortId', () => {
  test('is the booking id in lower-case base 36', () => {
    expect(stayShortId(84512307)).toBe('1ebe43')
    expect(stayShortId(35)).toBe('z')
  })

  test('always matches SHORT_ID_PATTERN, up to the largest safe integer', () => {
    for (const id of [1, 84512307, 999999999999, Number.MAX_SAFE_INTEGER]) {
      expect(stayShortId(id)).toMatch(SHORT_ID_PATTERN)
    }
  })

  test.each([0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1])(
    'throws for %p',
    (id) => {
      expect(() => stayShortId(id)).toThrow(RangeError)
    },
  )
})

describe('SHORT_ID_PATTERN', () => {
  test.each(['Ivanov', '', 'abc-def', 'a'.repeat(12)])(
    'rejects %j',
    (value) => {
      expect(SHORT_ID_PATTERN.test(value)).toBe(false)
    },
  )
})

describe('APARTMENT_CODE_PATTERN', () => {
  test.each(['A10', 'A11', 'A01'])('accepts %s', (code) => {
    expect(code).toMatch(APARTMENT_CODE_PATTERN)
  })

  test.each(['', 'a10', 'A1', 'A100', 'B10', 'A10 ', 'Ivanov'])(
    'refuses %p',
    (code) => {
      expect(code).not.toMatch(APARTMENT_CODE_PATTERN)
    },
  )
})
