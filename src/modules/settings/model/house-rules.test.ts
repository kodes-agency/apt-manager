import { describe, expect, test } from 'vitest'
import { nextHouseRules } from './house-rules'

const text = { en: 'Quiet after 22:00', bg: 'Тишина след 22:00' }

describe('nextHouseRules', () => {
  test('starts at version 1 when none were saved', () => {
    expect(nextHouseRules(null, text)).toEqual({ version: 1, text })
  })

  test('goes up by one on every save, even with the same text', () => {
    const current = { version: 4, text }
    expect(nextHouseRules(current, text).version).toBe(5)
  })

  test('does not change the current value', () => {
    const current = Object.freeze({ version: 1, text })
    expect(() => nextHouseRules(current, text)).not.toThrow()
  })
})
