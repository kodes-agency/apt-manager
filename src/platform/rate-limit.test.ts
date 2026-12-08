import { describe, expect, test } from 'vitest'
import { createFailureLimiter } from './rate-limit'

const T0 = new Date('2027-01-01T10:00:00Z')
const after = (ms: number): Date => new Date(T0.getTime() + ms)
const MINUTE = 60_000

function limiter(maxKeys = 100) {
  return createFailureLimiter({
    maxFailures: 3,
    windowMs: 10 * MINUTE,
    blockMs: 15 * MINUTE,
    maxKeys,
  })
}

describe('createFailureLimiter', () => {
  test('a client is not blocked until it reaches the failure limit inside the window', () => {
    const l = limiter()
    l.recordFailure('1.2.3.4', T0)
    l.recordFailure('1.2.3.4', after(MINUTE))
    expect(l.isBlocked('1.2.3.4', after(2 * MINUTE))).toBe(false)

    l.recordFailure('1.2.3.4', after(2 * MINUTE))

    expect(l.isBlocked('1.2.3.4', after(2 * MINUTE))).toBe(true)
  })

  test('the block lasts blockMs from the failure that reached the limit, then lifts', () => {
    const l = limiter()
    for (const m of [0, 1, 2]) l.recordFailure('a', after(m * MINUTE))

    expect(l.isBlocked('a', after(16 * MINUTE))).toBe(true)
    expect(l.isBlocked('a', after(17 * MINUTE + 1))).toBe(false)
  })

  test('failures older than the window do not count', () => {
    const l = limiter()
    l.recordFailure('a', T0)
    l.recordFailure('a', after(MINUTE))
    l.recordFailure('a', after(11 * MINUTE))

    expect(l.isBlocked('a', after(11 * MINUTE))).toBe(false)
  })

  test('clients are counted apart', () => {
    const l = limiter()
    for (const m of [0, 1, 2]) l.recordFailure('a', after(m * MINUTE))

    expect(l.isBlocked('a', after(3 * MINUTE))).toBe(true)
    expect(l.isBlocked('b', after(3 * MINUTE))).toBe(false)
  })

  test('it keeps at most maxKeys clients, dropping the oldest, so memory stays bounded', () => {
    const l = limiter(2)
    for (const m of [0, 1, 2]) l.recordFailure('old', after(m * MINUTE))
    l.recordFailure('b', after(3 * MINUTE))
    l.recordFailure('c', after(4 * MINUTE))

    expect(l.size()).toBe(2)
    expect(l.isBlocked('old', after(5 * MINUTE))).toBe(false)
  })

  test('refuses limits that are not positive whole numbers', () => {
    expect(() =>
      createFailureLimiter({
        maxFailures: 0,
        windowMs: MINUTE,
        blockMs: MINUTE,
        maxKeys: 10,
      }),
    ).toThrow()
  })
})
