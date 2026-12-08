// Tests for delivery routing and the bookkeeping of what was sent, as pure data.
import { describe, expect, test } from 'vitest'
import {
  applyDelivery,
  channelsToSend,
  needsDeliveryBanner,
  repeatChannels,
  repeatIntervalMinutes,
} from './delivery'
import type { DeliveryState } from './delivery'

const NOW = new Date('2026-12-20T12:00:00Z')
const EARLIER = new Date('2026-12-20T11:00:00Z')
const FRESH: DeliveryState = Object.freeze({
  telegramSentAt: null,
  emailSentAt: null,
  lastSentAt: null,
  deliveryError: null,
})

describe('channelsToSend', () => {
  test('urgent goes to Telegram and email', () => {
    expect(channelsToSend('urgent', FRESH)).toEqual(['telegram', 'email'])
  })

  test('normal goes to email only', () => {
    expect(channelsToSend('normal', FRESH)).toEqual(['email'])
  })

  test('skips a channel that already delivered, so a retry does not send twice', () => {
    const state = { ...FRESH, telegramSentAt: EARLIER }
    expect(channelsToSend('urgent', state)).toEqual(['email'])
  })

  test('is empty once every required channel delivered', () => {
    const state = { ...FRESH, telegramSentAt: EARLIER, emailSentAt: EARLIER }
    expect(channelsToSend('urgent', state)).toEqual([])
    expect(
      channelsToSend('normal', { ...FRESH, emailSentAt: EARLIER }),
    ).toEqual([])
  })
})

describe('repeatChannels', () => {
  test('repeats go to Telegram when it is configured', () => {
    expect(repeatChannels(['telegram', 'email'])).toEqual(['telegram'])
    expect(repeatChannels(['telegram'])).toEqual(['telegram'])
  })

  test('repeats go by email when Telegram is not configured', () => {
    expect(repeatChannels(['email'])).toEqual(['email'])
  })
})

describe('repeatIntervalMinutes', () => {
  test('is the setting when repeats go to Telegram', () => {
    expect(repeatIntervalMinutes(['telegram'], 10)).toBe(10)
    expect(repeatIntervalMinutes(['telegram'], 5)).toBe(5)
  })

  test('is at least 30 minutes when repeats go by email, longer when the setting is longer', () => {
    expect(repeatIntervalMinutes(['email'], 10)).toBe(30)
    expect(repeatIntervalMinutes(['email'], 30)).toBe(30)
    expect(repeatIntervalMinutes(['email'], 45)).toBe(45)
  })
})

describe('applyDelivery', () => {
  test('records the time of each channel that succeeded and clears the error', () => {
    const next = applyDelivery(
      FRESH,
      [
        { channel: 'telegram', error: null },
        { channel: 'email', error: null },
      ],
      NOW,
    )
    expect(next).toEqual({
      telegramSentAt: NOW,
      emailSentAt: NOW,
      lastSentAt: NOW,
      deliveryError: null,
    })
  })

  test('keeps the failure as channel and kind only, and leaves that channel unsent', () => {
    const next = applyDelivery(
      FRESH,
      [
        {
          channel: 'telegram',
          error: { kind: 'network', detail: 'ECONNRESET to api.telegram.org' },
        },
        { channel: 'email', error: null },
      ],
      NOW,
    )
    expect(next.telegramSentAt).toBeNull()
    expect(next.emailSentAt).toEqual(NOW)
    expect(next.deliveryError).toBe('telegram: network')
    expect(next.deliveryError).not.toContain('ECONNRESET')
  })

  test('lists several failures', () => {
    const next = applyDelivery(
      FRESH,
      [
        { channel: 'telegram', error: { kind: 'unauthorized', detail: 'x' } },
        { channel: 'email', error: { kind: 'rate_limited', detail: 'y' } },
      ],
      NOW,
    )
    expect(next.deliveryError).toBe(
      'telegram: unauthorized; email: rate_limited',
    )
    expect(next.lastSentAt).toBeNull()
  })

  test('a repeat that succeeds moves the last-sent time and keeps the first delivery times', () => {
    const before = {
      ...FRESH,
      telegramSentAt: EARLIER,
      emailSentAt: EARLIER,
      lastSentAt: EARLIER,
    }
    const next = applyDelivery(
      before,
      [{ channel: 'telegram', error: null }],
      NOW,
    )
    expect(next).toEqual({
      telegramSentAt: EARLIER,
      emailSentAt: EARLIER,
      lastSentAt: NOW,
      deliveryError: null,
    })
  })

  test('a repeat that succeeds does not wipe an earlier failure of the other channel', () => {
    const before = {
      ...FRESH,
      telegramSentAt: EARLIER,
      lastSentAt: EARLIER,
      deliveryError: 'email: network',
    }
    const next = applyDelivery(
      before,
      [{ channel: 'telegram', error: null }],
      NOW,
    )
    expect(next.deliveryError).toBe('email: network')
    expect(next.lastSentAt).toEqual(NOW)
  })

  test.each([
    ['free text after the channel', 'email: Ivan Petrov 0888123456'],
    ['an unknown kind', 'email: exploded'],
    ['a kind with trailing text', 'email: network, ivan@example.com'],
  ])(
    'a stored failure with %s is dropped, not kept verbatim',
    (_label, stored) => {
      const before = {
        ...FRESH,
        telegramSentAt: EARLIER,
        deliveryError: stored,
      }

      const next = applyDelivery(
        before,
        [{ channel: 'telegram', error: null }],
        NOW,
      )

      expect(next.deliveryError).toBeNull()
    },
  )

  test('a channel that delivers after failing clears its own failure only', () => {
    const before = {
      ...FRESH,
      telegramSentAt: EARLIER,
      deliveryError: 'telegram: network; email: rate_limited',
    }
    const next = applyDelivery(before, [{ channel: 'email', error: null }], NOW)
    expect(next.deliveryError).toBe('telegram: network')
    expect(next.emailSentAt).toEqual(NOW)
  })

  test('a new failure replaces the old one of the same channel', () => {
    const before = { ...FRESH, deliveryError: 'telegram: network' }
    const next = applyDelivery(
      before,
      [{ channel: 'telegram', error: { kind: 'rejected', detail: '' } }],
      NOW,
    )
    expect(next.deliveryError).toBe('telegram: rejected')
  })

  test('a repeat that fails keeps the last-sent time so it is tried again on the next run', () => {
    const before = {
      ...FRESH,
      telegramSentAt: EARLIER,
      emailSentAt: EARLIER,
      lastSentAt: EARLIER,
    }
    const next = applyDelivery(
      before,
      [{ channel: 'telegram', error: { kind: 'network', detail: '' } }],
      NOW,
    )
    expect(next.lastSentAt).toEqual(EARLIER)
    expect(next.deliveryError).toBe('telegram: network')
  })

  test('does not change its input', () => {
    const before = Object.freeze({ ...FRESH })
    expect(() =>
      applyDelivery(before, [{ channel: 'email', error: null }], NOW),
    ).not.toThrow()
    expect(before.emailSentAt).toBeNull()
  })

  test('with no outcomes, the state is unchanged', () => {
    expect(applyDelivery(FRESH, [], NOW)).toEqual(FRESH)
  })
})

describe('needsDeliveryBanner', () => {
  test('is true when delivery failed and no channel ever delivered', () => {
    expect(
      needsDeliveryBanner({
        ...FRESH,
        deliveryError: 'telegram: network; email: network',
      }),
    ).toBe(true)
  })

  test('is false when at least one channel delivered', () => {
    expect(
      needsDeliveryBanner({
        ...FRESH,
        emailSentAt: EARLIER,
        deliveryError: 'telegram: network',
      }),
    ).toBe(false)
  })

  test('is false when nothing failed', () => {
    expect(needsDeliveryBanner(FRESH)).toBe(false)
  })
})
