import { describe, expect, test } from 'vitest'
import { DOOR_CODES_PAUSED } from '#/server/admin/action-result'
import { FREQUENT_RUN } from '#/shared/cadence'
import {
  isDoorCodesPaused,
  newCodeWords,
  noShowWords,
  revokeCodeWords,
} from './door-code-words'

const dialogs = [revokeCodeWords, newCodeWords, noShowWords]

describe('isDoorCodesPaused', () => {
  test('is true only when the layout lists the door-code pause', () => {
    const words = 'x'
    expect(
      isDoorCodesPaused({ pausedSteps: [{ pause: 'door_codes', words }] }),
    ).toBe(true)
    expect(
      isDoorCodesPaused({ pausedSteps: [{ pause: 'guest_messages', words }] }),
    ).toBe(false)
    expect(isDoorCodesPaused({ pausedSteps: [] })).toBe(false)
  })

  test('is false while there is no layout', () => {
    expect(isDoorCodesPaused(null)).toBe(false)
    expect(isDoorCodesPaused(undefined)).toBe(false)
  })
})

describe('the confirm dialogs', () => {
  test.each(dialogs)('%o never says "five-minute"', (words) => {
    for (const isPaused of [false, true])
      expect(words(isPaused)).not.toMatch(/five-minute/i)
  })

  test.each([revokeCodeWords, noShowWords])(
    '%o names the run from the shared cadence',
    (words) => {
      for (const isPaused of [false, true])
        expect(words(isPaused)).toContain(FREQUENT_RUN)
    },
  )

  test.each([revokeCodeWords, noShowWords])(
    '%o promises the keypad change only while door codes run',
    (words) => {
      expect(words(false)).toMatch(/on the next 5-minute run/)
      expect(words(false)).not.toContain(DOOR_CODES_PAUSED)
      expect(words(true)).toContain(DOOR_CODES_PAUSED)
      expect(words(true)).not.toMatch(/removed from the keypad on the next/)
    },
  )

  test('a new code while paused says the current one keeps working', () => {
    expect(newCodeWords(true)).toContain(DOOR_CODES_PAUSED)
    expect(newCodeWords(true)).toContain('keeps opening the door')
  })
})
