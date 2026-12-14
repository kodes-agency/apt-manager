import { describe, expect, test } from 'vitest'
import { nextHouseRules } from './house-rules'

const text = { en: 'Quiet after 22:00', bg: 'Тишина след 22:00' }
const highlights = [
  {
    sign: 'quiet',
    kind: 'asked',
    title: { en: 'Quiet after 22:00', bg: 'Тишина след 22:00' },
    detail: { en: '', bg: '' },
  },
] as const
const content = { text, highlights }

describe('nextHouseRules', () => {
  test('starts at version 1 when none were saved', () => {
    expect(nextHouseRules(null, content)).toEqual({
      version: 1,
      text,
      highlights,
    })
  })

  test('goes up by one on every save, even with the same content', () => {
    const current = { version: 4, text, highlights: [...highlights] }
    expect(nextHouseRules(current, content).version).toBe(5)
  })

  test('keeps rules with no highlighted ones', () => {
    expect(nextHouseRules(null, { text, highlights: [] })).toEqual({
      version: 1,
      text,
      highlights: [],
    })
  })

  test('does not change the current value', () => {
    const current = Object.freeze({ version: 1, text, highlights: [] })
    expect(() => nextHouseRules(current, content)).not.toThrow()
  })
})
