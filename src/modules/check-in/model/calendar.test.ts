import { describe, expect, test } from 'vitest'
import { ADULT_AGE, isMinorOn } from './calendar'

describe('isMinorOn', () => {
  test('adulthood is 18', () => {
    expect(ADULT_AGE).toBe(18)
  })

  test('is true on the day before the 18th birthday and false on it', () => {
    expect(isMinorOn('2009-03-10', '2027-03-09')).toBe(true)
    expect(isMinorOn('2009-03-10', '2027-03-10')).toBe(false)
  })

  test('a 29 February birthday makes the guest an adult on 28 February in a common year', () => {
    expect(isMinorOn('2008-02-29', '2026-02-27')).toBe(true)
    expect(isMinorOn('2008-02-29', '2026-02-28')).toBe(false)
  })
})
