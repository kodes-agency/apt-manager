import { createCsrfMiddleware } from '@tanstack/react-start'
import { describe, expect, test } from 'vitest'
import {
  appCsrfOptions,
  csrfMiddlewareOptions,
  shouldCheckCsrf,
  trustedOrigins,
} from './csrf'

const check = (
  handlerType: 'serverFn' | 'router',
  method: string,
  pathname: string,
) => shouldCheckCsrf({ handlerType, method, pathname })

describe('shouldCheckCsrf', () => {
  test('checks every server function call, GET included', () => {
    expect(check('serverFn', 'POST', '/_serverFn/abc')).toBe(true)
    expect(check('serverFn', 'GET', '/_serverFn/abc')).toBe(true)
  })

  test('checks unsafe methods on other routes, like the auth API', () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      expect(check('router', method, '/api/auth/sign-in/email')).toBe(true)
    }
  })

  test('lets page loads through, so links from the booking chat open', () => {
    for (const method of ['GET', 'HEAD', 'OPTIONS']) {
      expect(check('router', method, '/admin')).toBe(false)
    }
  })

  test('skips webhooks, which prove themselves with a secret header', () => {
    expect(check('router', 'POST', '/webhooks/beds24')).toBe(false)
    expect(check('router', 'POST', '/webhooksX')).toBe(true)
  })
})

const ADMIN = 'https://admin.example.test'
const GUEST = 'https://stay.example.test'

describe('trustedOrigins', () => {
  test('is the admin origin, plus the guest origin when one is set', () => {
    expect(trustedOrigins({ BETTER_AUTH_URL: ADMIN })).toEqual([ADMIN])
    expect(
      trustedOrigins({ BETTER_AUTH_URL: ADMIN, GUEST_ORIGIN: GUEST }),
    ).toEqual([ADMIN, GUEST])
  })
})

// The real TanStack middleware with the app's options: Sec-Fetch-Site first, then Origin, then Referer.
describe('the CSRF middleware with the app options', () => {
  const PASSED = 'passed'
  const middleware = createCsrfMiddleware(
    csrfMiddlewareOptions(() => [ADMIN, GUEST]),
  )
  const envMiddleware = createCsrfMiddleware(
    appCsrfOptions(() => ({ BETTER_AUTH_URL: ADMIN, GUEST_ORIGIN: GUEST })),
  )
  async function call(
    method: 'GET' | 'POST',
    headers: Record<string, string>,
    use: typeof middleware = middleware,
  ): Promise<'passed' | 'refused'> {
    const run = use.options.server as unknown as (
      ctx: unknown,
    ) => Promise<unknown>
    const request = new Request('http://localhost:3000/_serverFn/abc', {
      method,
      headers,
    })
    const result = await run({
      request,
      pathname: '/_serverFn/abc',
      handlerType: 'serverFn',
      context: {},
      next: () => PASSED,
    })
    if (result === PASSED) return 'passed'
    expect(result).toBeInstanceOf(Response)
    expect((result as Response).status).toBe(403)
    return 'refused'
  }

  test('Sec-Fetch-Site comes first: same-origin passes, same-site and cross-site are refused', async () => {
    expect(await call('POST', { 'sec-fetch-site': 'same-origin' })).toBe(
      'passed',
    )
    for (const site of ['same-site', 'cross-site', 'none']) {
      expect(
        await call('POST', { 'sec-fetch-site': site, origin: ADMIN }),
      ).toBe('refused')
    }
  })

  test.each([
    ['the admin origin', ADMIN],
    ['the guest origin', GUEST],
  ])(
    'without Sec-Fetch-Site (Safari before 16.4), %s passes',
    async (_label, origin) => {
      expect(await call('POST', { origin })).toBe('passed')
      expect(await call('GET', { referer: `${origin}/s/some-path` })).toBe(
        'passed',
      )
    },
  )

  test('a foreign or opaque origin is refused, also as a Referer', async () => {
    expect(await call('POST', { origin: 'https://evil.example' })).toBe(
      'refused',
    )
    expect(await call('POST', { origin: 'null' })).toBe('refused')
    expect(await call('POST', { origin: `${ADMIN}.evil.example` })).toBe(
      'refused',
    )
    expect(
      await call('GET', { referer: 'https://evil.example/s/some-path' }),
    ).toBe('refused')
  })

  test('appCsrfOptions trusts the guest origin from the env, and nothing else', async () => {
    expect(await call('POST', { origin: GUEST }, envMiddleware)).toBe('passed')
    expect(await call('POST', { origin: ADMIN }, envMiddleware)).toBe('passed')
    expect(
      await call('POST', { origin: 'https://evil.example' }, envMiddleware),
    ).toBe('refused')
  })

  test('appCsrfOptions without GUEST_ORIGIN trusts only the admin origin', async () => {
    const adminOnly = createCsrfMiddleware(
      appCsrfOptions(() => ({ BETTER_AUTH_URL: ADMIN })),
    )
    expect(await call('POST', { origin: GUEST }, adminOnly)).toBe('refused')
  })

  test('a Referer must match the origin exactly: look-alike host, userinfo and other ports are refused', async () => {
    for (const referer of [
      'https://admin.example.test.evil.example/',
      'https://admin.example.test@evil.example/',
      'https://admin.example.test:8443/',
    ]) {
      expect(await call('GET', { referer })).toBe('refused')
    }
  })

  test('a Referer with the default port or an upper-case host is the same origin', async () => {
    expect(await call('GET', { referer: `${ADMIN}:443/x` })).toBe('passed')
    expect(await call('GET', { referer: 'https://ADMIN.EXAMPLE.TEST/x' })).toBe(
      'passed',
    )
  })

  test('with no signal at all, POST and GET are both refused (GET server functions have side effects)', async () => {
    expect(await call('POST', {})).toBe('refused')
    expect(await call('GET', {})).toBe('refused')
  })
})
