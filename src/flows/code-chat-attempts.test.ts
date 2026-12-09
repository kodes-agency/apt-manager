// The chat send's attempts rules with the clock passed in: when a grant may be tried again, when the step gives up,
// and how each kind of failure is counted.
import { describe, expect, test } from 'vitest'
import {
  CHAT_MAYBE_SENT_WAIT_MINUTES,
  MAX_CHAT_MAYBE_SENT,
  MAX_CHAT_REFUSALS,
  afterFailure,
  chatReadiness,
} from './code-chat-attempts'
import type { ChatAttempts } from './code-chat-attempts'

const LAST_TRY = new Date('2027-01-10T10:00:00Z')
const minutesAfter = (minutes: number): Date =>
  new Date(LAST_TRY.getTime() + minutes * 60_000)

const attempts = (over: Partial<ChatAttempts> = {}): ChatAttempts => ({
  refusals: 0,
  maybeSent: 0,
  lastTryAt: LAST_TRY.toISOString(),
  ...over,
})

describe('chatReadiness', () => {
  test('a grant never tried is ready', () => {
    expect(chatReadiness(null, LAST_TRY)).toBe('ready')
  })

  test('after refusals only, the next run may try again at once', () => {
    expect(
      chatReadiness(attempts({ refusals: MAX_CHAT_REFUSALS - 1 }), LAST_TRY),
    ).toBe('ready')
  })

  test('after a maybe-sent try it waits the whole window and is ready exactly when the window ends', () => {
    const tried = attempts({ maybeSent: 1 })
    expect(chatReadiness(tried, LAST_TRY)).toBe('waiting')
    expect(
      chatReadiness(tried, minutesAfter(CHAT_MAYBE_SENT_WAIT_MINUTES - 1)),
    ).toBe('waiting')
    expect(
      chatReadiness(tried, minutesAfter(CHAT_MAYBE_SENT_WAIT_MINUTES)),
    ).toBe('ready')
    expect(
      chatReadiness(tried, minutesAfter(CHAT_MAYBE_SENT_WAIT_MINUTES + 1)),
    ).toBe('ready')
  })

  test('a window that starts again from a later try waits again', () => {
    const second = afterFailure(
      attempts({ maybeSent: 1 }),
      'network',
      minutesAfter(CHAT_MAYBE_SENT_WAIT_MINUTES),
    )
    expect(
      chatReadiness(second, minutesAfter(CHAT_MAYBE_SENT_WAIT_MINUTES + 29)),
    ).toBe('waiting')
    expect(
      chatReadiness(second, minutesAfter(CHAT_MAYBE_SENT_WAIT_MINUTES * 2)),
    ).toBe('ready')
  })

  test('gives up at the refusal limit and at the maybe-sent limit, not one before', () => {
    const later = minutesAfter(24 * 60)
    expect(
      chatReadiness(attempts({ refusals: MAX_CHAT_REFUSALS - 1 }), later),
    ).toBe('ready')
    expect(
      chatReadiness(attempts({ refusals: MAX_CHAT_REFUSALS }), later),
    ).toBe('gave_up')
    expect(
      chatReadiness(attempts({ maybeSent: MAX_CHAT_MAYBE_SENT - 1 }), later),
    ).toBe('ready')
    expect(
      chatReadiness(attempts({ maybeSent: MAX_CHAT_MAYBE_SENT }), later),
    ).toBe('gave_up')
  })

  test('sent by hand wins over giving up and over waiting', () => {
    const byHand = attempts({
      refusals: MAX_CHAT_REFUSALS,
      maybeSent: 1,
      sentByHandAt: LAST_TRY.toISOString(),
    })
    expect(chatReadiness(byHand, LAST_TRY)).toBe('sent_by_hand')
  })
})

describe('afterFailure', () => {
  test('starts the counts from nothing and stamps the time of the try', () => {
    expect(afterFailure(null, 'network', LAST_TRY)).toEqual({
      refusals: 0,
      maybeSent: 1,
      lastTryAt: LAST_TRY.toISOString(),
    })
  })

  test.each([
    'network',
    'unknown',
    'invalid_response',
    'rate_limited',
  ] as const)('a %s failure counts as maybe sent', (kind) => {
    expect(afterFailure(attempts(), kind, LAST_TRY)).toMatchObject({
      refusals: 0,
      maybeSent: 1,
    })
  })

  test('a definite refusal counts as a refusal and keeps the earlier counts', () => {
    const next = afterFailure(
      attempts({ refusals: 1, maybeSent: 2 }),
      'rejected',
      minutesAfter(5),
    )
    expect(next).toEqual({
      refusals: 2,
      maybeSent: 2,
      lastTryAt: minutesAfter(5).toISOString(),
    })
  })

  test('counting up to the limit turns ready into gave_up', () => {
    let state: ChatAttempts | null = null
    for (let i = 0; i < MAX_CHAT_REFUSALS; i += 1)
      state = afterFailure(state, 'rejected', minutesAfter(i))
    expect(chatReadiness(state, minutesAfter(MAX_CHAT_REFUSALS))).toBe(
      'gave_up',
    )
  })
})
