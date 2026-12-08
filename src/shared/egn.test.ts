import { describe, expect, test } from 'vitest'
import { egnBirthDate, egnSex, hasValidEgnChecksum, isEgnFormat } from './egn'

// Worked by hand with weights 2,4,8,5,10,9,7,3,6 (sum mod 11, 10 becomes 0):
//   8508010137: sum 106, 106 mod 11 = 7, so the last digit 7 is right. Born 1985-08-01, 9th digit 3 (odd) = female.
//   0541010016: sum 72, 72 mod 11 = 6. Month 41 = January 2000s: 2005-01-01, 9th digit 1 (odd) = female.
//   7523169263: sum 234, 234 mod 11 = 3. Month 23 = March 1800s: 1875-03-16, 9th digit 6 (even) = male.
const BORN_1985_FEMALE = '8508010137'
const BORN_2005_FEMALE = '0541010016'
const BORN_1875_MALE = '7523169263'

describe('isEgnFormat', () => {
  test('accepts exactly ten digits', () => {
    expect(isEgnFormat(BORN_1985_FEMALE)).toBe(true)
    expect(isEgnFormat('0000000000')).toBe(true)
  })

  test.each([
    '',
    '123456789',
    '12345678901',
    '85080101a7',
    ' 8508010137',
    '8508 010137',
    '８５０８０１０１３７',
  ])('rejects %j', (value) => {
    expect(isEgnFormat(value)).toBe(false)
  })
})

describe('hasValidEgnChecksum', () => {
  test('is true when the last digit matches', () => {
    expect(hasValidEgnChecksum(BORN_1985_FEMALE)).toBe(true)
    expect(hasValidEgnChecksum(BORN_2005_FEMALE)).toBe(true)
    expect(hasValidEgnChecksum(BORN_1875_MALE)).toBe(true)
  })

  test('is false when the last digit is off (the Ministry specimen 8508010133 fails)', () => {
    expect(hasValidEgnChecksum('8508010133')).toBe(false)
  })

  test('treats a remainder of 10 as a check digit of 0', () => {
    // 000200000: the 4th digit has weight 5, so the sum is 10 and 10 mod 11 = 10, which counts as 0.
    expect(hasValidEgnChecksum('0002000000')).toBe(true)
    expect(hasValidEgnChecksum('0002000001')).toBe(false)
  })

  test('is false for anything that is not ten digits', () => {
    expect(hasValidEgnChecksum('850801013')).toBe(false)
    expect(hasValidEgnChecksum('abc')).toBe(false)
  })
})

describe('egnBirthDate', () => {
  test('reads the 1900s from a month of 01-12', () => {
    expect(egnBirthDate(BORN_1985_FEMALE)).toBe('1985-08-01')
  })

  test('reads the 2000s from a month of 41-52', () => {
    expect(egnBirthDate(BORN_2005_FEMALE)).toBe('2005-01-01')
    expect(egnBirthDate('0052290000')).toBe('2000-12-29')
  })

  test('reads the 1800s from a month of 21-32', () => {
    expect(egnBirthDate(BORN_1875_MALE)).toBe('1875-03-16')
  })

  test('knows leap days: 2000-02-29 is real, 2001-02-29 is not', () => {
    expect(egnBirthDate('0042290000')).toBe('2000-02-29')
    expect(egnBirthDate('0142290000')).toBeNull()
    expect(egnBirthDate('0002290000')).toBeNull() // 1900 was not a leap year
  })

  test.each([
    '0013010000',
    '0000010000',
    '0053010000',
    '0033010000',
    '8508320000',
    '8508000000',
  ])('returns null for the impossible date in %s', (egn) => {
    expect(egnBirthDate(egn)).toBeNull()
  })

  test('returns null when the input is not ten digits', () => {
    expect(egnBirthDate('850801')).toBeNull()
  })
})

describe('egnSex', () => {
  test('an even 9th digit is male, an odd one female', () => {
    expect(egnSex(BORN_1875_MALE)).toBe('M')
    expect(egnSex(BORN_1985_FEMALE)).toBe('F')
    expect(egnSex('0000000000')).toBe('M')
  })

  test('returns null when the input is not ten digits', () => {
    expect(egnSex('1')).toBeNull()
  })
})
