// Tests for the repeat rule: which open alerts are sent again, and when.
import { describe, expect, test } from 'vitest'
import { shouldRepeat } from './repeat'
import type { OpenAlertState } from './repeat'

const MINUTE = 60_000
const NOW = new Date('2026-12-20T12:00:00Z')
const REPEAT_MINUTES = 10

function alert(overrides: Partial<OpenAlertState> = {}): OpenAlertState {
  return {
    severity: 'urgent',
    repeats: 1,
    lastSentAt: new Date(NOW.getTime() - 10 * MINUTE),
    acknowledgedAt: null,
    resolvedAt: null,
    ...overrides,
  }
}

describe('shouldRepeat', () => {
  test('repeats an unacknowledged way-in alert once the interval has passed', () => {
    expect(shouldRepeat(alert(), NOW, REPEAT_MINUTES)).toBe(true)
  })

  test('waits until the interval has passed', () => {
    const recent = alert({
      lastSentAt: new Date(NOW.getTime() - 9 * MINUTE - 59_000),
    })
    expect(shouldRepeat(recent, NOW, REPEAT_MINUTES)).toBe(false)
  })

  test('mode 1 stops when acknowledged', () => {
    expect(
      shouldRepeat(
        alert({ acknowledgedAt: new Date(NOW.getTime() - MINUTE) }),
        NOW,
        REPEAT_MINUTES,
      ),
    ).toBe(false)
  })

  test('mode 2 ignores acknowledgement', () => {
    const held = alert({
      repeats: 2,
      acknowledgedAt: new Date(NOW.getTime() - MINUTE),
    })
    expect(shouldRepeat(held, NOW, REPEAT_MINUTES)).toBe(true)
  })

  test('stops once resolved, in either mode', () => {
    const resolvedAt = new Date(NOW.getTime() - MINUTE)
    expect(shouldRepeat(alert({ resolvedAt }), NOW, REPEAT_MINUTES)).toBe(false)
    expect(
      shouldRepeat(alert({ repeats: 2, resolvedAt }), NOW, REPEAT_MINUTES),
    ).toBe(false)
  })

  test('mode 0 never repeats', () => {
    expect(
      shouldRepeat(
        alert({ repeats: 0, lastSentAt: new Date(0) }),
        NOW,
        REPEAT_MINUTES,
      ),
    ).toBe(false)
  })

  test('a normal (email-only) alert never repeats, whatever its mode says', () => {
    expect(
      shouldRepeat(alert({ severity: 'normal' }), NOW, REPEAT_MINUTES),
    ).toBe(false)
  })

  test('an alert that was never sent is a first delivery, not a repeat', () => {
    expect(shouldRepeat(alert({ lastSentAt: null }), NOW, REPEAT_MINUTES)).toBe(
      false,
    )
  })

  test('a last send in the future (clock skew) does not repeat', () => {
    expect(
      shouldRepeat(
        alert({ lastSentAt: new Date(NOW.getTime() + MINUTE) }),
        NOW,
        REPEAT_MINUTES,
      ),
    ).toBe(false)
  })

  test.each([0, -5, Number.NaN, 1.5])(
    'rejects an interval of %s minutes',
    (minutes) => {
      expect(() => shouldRepeat(alert(), NOW, minutes)).toThrow()
    },
  )
})
