import { describe, expect, test } from 'vitest'
import {
  DOCUMENT_NUMBER_PATTERN,
  MAX_DOCUMENT_NUMBER_LENGTH,
  MAX_NAME_LENGTH,
  startsLikeFormula,
} from './esti-limits'

describe('limits', () => {
  test('match the ЕСТИ interface description', () => {
    expect(MAX_NAME_LENGTH).toBe(150)
    expect(MAX_DOCUMENT_NUMBER_LENGTH).toBe(20)
  })
})

describe('DOCUMENT_NUMBER_PATTERN', () => {
  test.each(['A', '123456789', 'AB1234567', 'A'.repeat(20)])(
    'accepts %s',
    (v) => {
      expect(DOCUMENT_NUMBER_PATTERN.test(v)).toBe(true)
    },
  )

  test.each([
    '',
    'A'.repeat(21),
    'ab123',
    'AB 123',
    'AB-123',
    "=cmd|'/C calc'!A0",
    '+1',
    '@SUM(1)',
    'AB123\n',
    'АБ123',
  ])('rejects %j', (v) => {
    expect(DOCUMENT_NUMBER_PATTERN.test(v)).toBe(false)
  })
})

describe('startsLikeFormula', () => {
  test.each(['=1+1', '+1', '-1', '@SUM(A1)', '\tx', '\rx'])(
    'is true for %j',
    (v) => {
      expect(startsLikeFormula(v)).toBe(true)
    },
  )

  test.each(['', 'Ivan', 'a=b', '1+1', ' =1', "O'Brien", 'Ünal'])(
    'is false for %j',
    (v) => {
      expect(startsLikeFormula(v)).toBe(false)
    },
  )
})
