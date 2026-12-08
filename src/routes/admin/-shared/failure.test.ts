import { describe, expect, test, vi } from 'vitest'
import { FAILURE_WORDS, classifyFailure } from './failure'

const online = { isOnline: true }

describe('classifyFailure', () => {
  test('an owner access error is a session that ended, however it crossed the wire', () => {
    const real = Object.assign(new Error('Owner sign-in required'), {
      name: 'OwnerAccessError',
      status: 401,
    })
    expect(classifyFailure(real, online)).toBe('session')
    expect(classifyFailure({ status: 403 }, online)).toBe('session')
    expect(classifyFailure({ statusCode: 401 }, online)).toBe('session')
    expect(
      classifyFailure(
        Object.assign(new Error('x'), { name: 'OwnerAccessError' }),
        online,
      ),
    ).toBe('session')
    expect(classifyFailure(new Error('Owner sign-in required'), online)).toBe(
      'session',
    )
    expect(
      classifyFailure(new Error('Set up the authenticator app first'), online),
    ).toBe('session')
    expect(
      classifyFailure(new Error('wrapped', { cause: { status: 401 } }), online),
    ).toBe('session')
  })

  test('a failed fetch, or a browser that is offline, is no network', () => {
    expect(classifyFailure(new TypeError('Failed to fetch'), online)).toBe(
      'offline',
    )
    expect(classifyFailure(new TypeError('Load failed'), online)).toBe(
      'offline',
    )
    expect(
      classifyFailure(
        new TypeError('NetworkError when attempting to fetch resource.'),
        online,
      ),
    ).toBe('offline')
    expect(classifyFailure(new Error('boom'), { isOnline: false })).toBe(
      'offline',
    )
  })

  test('anything else is the server failing', () => {
    expect(
      classifyFailure(new Error('relation "x" does not exist'), online),
    ).toBe('server')
    expect(classifyFailure({ status: 500 }, online)).toBe('server')
    expect(classifyFailure(new TypeError('x is not a function'), online)).toBe(
      'server',
    )
    expect(classifyFailure(undefined, online)).toBe('server')
    expect(classifyFailure('text', online)).toBe('server')
  })

  test('a navigator without onLine (Node during SSR) is not offline (ADM-12 flake)', () => {
    // Node 22 has a global navigator with no onLine. The server-rendered error page said "could not be reached"
    // for a server error until hydration replaced it.
    try {
      vi.stubGlobal('navigator', { userAgent: 'Node.js/22' })
      expect(classifyFailure(new Error('Something went wrong'))).toBe('server')
      vi.stubGlobal('navigator', undefined)
      expect(classifyFailure(new Error('Something went wrong'))).toBe('server')
      vi.stubGlobal('navigator', { onLine: false })
      expect(classifyFailure(new Error('Something went wrong'))).toBe('offline')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  test('each kind has plain words that never repeat the raw error', () => {
    expect(FAILURE_WORDS.session).toMatch(/session/i)
    expect(FAILURE_WORDS.offline).toMatch(/connection/i)
    expect(FAILURE_WORDS.server).toMatch(/server/i)
  })
})
