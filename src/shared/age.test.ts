import { describe, expect, test } from 'vitest'
import { ageOn } from './age'

describe('ageOn', () => {
  test('counts whole years, turning over on the birthday itself', () => {
    expect(ageOn('2009-03-10', '2027-03-09')).toBe(17)
    expect(ageOn('2009-03-10', '2027-03-10')).toBe(18)
    expect(ageOn('2009-03-10', '2027-03-11')).toBe(18)
  })

  test('a 29 February birthday turns over on 28 February in a year without one (the stricter reading)', () => {
    expect(ageOn('2008-02-29', '2026-02-27')).toBe(17)
    expect(ageOn('2008-02-29', '2026-02-28')).toBe(18)
    expect(ageOn('2008-02-29', '2028-02-28')).toBe(19) // 2028 has a 29th: the 28th is still the day before
    expect(ageOn('2008-02-29', '2028-02-29')).toBe(20)
  })

  test('century years follow the Gregorian rule (2100 is not a leap year, 2000 is)', () => {
    expect(ageOn('2096-02-29', '2100-02-28')).toBe(4)
    expect(ageOn('1996-02-29', '2000-02-28')).toBe(3)
  })

  test('is 0 on the day of birth', () => {
    expect(ageOn('2027-03-10', '2027-03-10')).toBe(0)
  })
})
