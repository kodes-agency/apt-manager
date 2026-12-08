import { describe, expect, test } from 'vitest'
import { BASE_PERMISSIONS_POLICY, NON_HTML_CSP, cspFor } from './csp'
import {
  SECURITY_HEADERS,
  cacheControlFor,
  withSecurityHeaders,
} from './security-headers'

const NONCE = 'AAAAAAAAAAAAAAAAAAAAAA=='
const html = (init?: ResponseInit) =>
  new Response('<!doctype html><html></html>', {
    ...init,
    headers: { 'content-type': 'text/html; charset=utf-8', ...init?.headers },
  })

describe('withSecurityHeaders', () => {
  test('adds every header to an error response, with the policy for answers that are not pages', () => {
    const response = withSecurityHeaders(
      new Response('Not Found', { status: 404 }),
    )
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      if (name === 'content-security-policy') continue
      expect(response.headers.get(name)).toBe(value)
    }
    expect(response.headers.get('content-security-policy')).toBe(NON_HTML_CSP)
    expect(response.status).toBe(404)
  })

  test('gives an HTML page the policy with its nonce', () => {
    const response = withSecurityHeaders(html(), {
      page: { pathname: '/admin/login', nonce: NONCE },
    })
    const expected = cspFor({ pathname: '/admin/login', nonce: NONCE })
    expect(response.headers.get('content-security-policy')).toBe(
      expected.contentSecurityPolicy,
    )
    expect(response.headers.get('permissions-policy')).toBe(
      BASE_PERMISSIONS_POLICY,
    )
  })

  test('gives the check-in page its camera', () => {
    const response = withSecurityHeaders(html(), {
      page: { pathname: '/s/abc/check-in', nonce: NONCE },
    })
    expect(response.headers.get('content-security-policy')).toContain(
      'wasm-unsafe-eval',
    )
    expect(response.headers.get('permissions-policy')).toContain(
      'camera=(self)',
    )
  })

  test('gives an answer that is not HTML no nonce, even when the request had one', () => {
    const response = withSecurityHeaders(Response.json({ ok: true }), {
      page: { pathname: '/api/auth/get-session', nonce: NONCE },
    })
    expect(response.headers.get('content-security-policy')).toBe(NON_HTML_CSP)
  })

  test('keeps a policy the route set itself', () => {
    const response = withSecurityHeaders(
      html({ headers: { 'content-security-policy': "default-src 'none'" } }),
      { page: { pathname: '/', nonce: NONCE } },
    )
    expect(response.headers.get('content-security-policy')).toBe(
      "default-src 'none'",
    )
  })

  test('keeps a header the route set itself', () => {
    const response = withSecurityHeaders(
      new Response('ok', { headers: { 'referrer-policy': 'no-referrer' } }),
    )
    expect(response.headers.get('referrer-policy')).toBe('no-referrer')
  })
})

describe('SECURITY_HEADERS (static files)', () => {
  test('carry a policy with no nonce: a built file is the same for every request', () => {
    expect(SECURITY_HEADERS['content-security-policy']).toContain(
      "frame-ancestors 'none'",
    )
    expect(SECURITY_HEADERS['content-security-policy']).not.toContain('nonce-')
  })
})

describe('cacheControlFor', () => {
  test.each([
    ['an admin page', '/admin', 'router'],
    ['an admin sub-page', '/admin/security', 'router'],
    ['the sign-in page', '/admin/login', 'router'],
    ['an auth endpoint', '/api/auth/get-session', 'router'],
    ['a server function call', '/_serverFn/abc', 'serverFn'],
  ] as const)('%s is never stored', (_label, pathname, handlerType) => {
    expect(cacheControlFor({ pathname, handlerType })).toBe('no-store')
  })

  test.each([
    ['a guest page', '/s/token'],
    ['a guest sub-page', '/s/token/access'],
    ['the offline test page', '/offline-check'],
  ] as const)(
    '%s may be saved on the phone, but is checked with the server each time',
    (_label, pathname) => {
      expect(cacheControlFor({ pathname, handlerType: 'router' })).toBe(
        'private, no-cache',
      )
    },
  )

  test.each([
    ['the landing page', '/'],
    ['a page that only starts like admin', '/administrator'],
  ] as const)('%s gets no rule', (_label, pathname) => {
    expect(cacheControlFor({ pathname, handlerType: 'router' })).toBeUndefined()
  })
})

describe('withSecurityHeaders and Cache-Control', () => {
  test('no-store replaces whatever the route set', () => {
    const response = withSecurityHeaders(
      new Response('ok', { headers: { 'cache-control': 'max-age=60' } }),
      { cacheControl: 'no-store' },
    )
    expect(response.headers.get('cache-control')).toBe('no-store')
  })

  test('another rule is a default the route may override', () => {
    const response = withSecurityHeaders(
      new Response('ok', { headers: { 'cache-control': 'no-store' } }),
      { cacheControl: 'private, no-cache' },
    )
    expect(response.headers.get('cache-control')).toBe('no-store')
  })
})

describe('cacheControlFor and letter case', () => {
  test.each(['/ADMIN', '/Admin/Login', '/API/AUTH/x'])(
    '%s is never stored: the router matches paths in any case',
    (pathname) => {
      expect(cacheControlFor({ pathname, handlerType: 'router' })).toBe(
        'no-store',
      )
    },
  )

  test.each(['/S/abc', '/OFFLINE-CHECK'])(
    '%s may be saved on the phone',
    (pathname) => {
      expect(cacheControlFor({ pathname, handlerType: 'router' })).toBe(
        'private, no-cache',
      )
    },
  )
})

describe('withSecurityHeaders on guest pages', () => {
  const guestHeaders = (response: Response) => ({
    referrer: response.headers.get('referrer-policy'),
    robots: response.headers.get('x-robots-tag'),
  })
  // same-origin, not no-referrer: the page's own server function calls carry a Referer, which the CSRF check needs
  // in browsers without Sec-Fetch-Site (Safari before 16.4); other sites still never see the /s/<token> address.
  const expected = { referrer: 'same-origin', robots: 'noindex, nofollow' }

  test.each([
    ['an HTML page', () => html(), '/s/abc'],
    ['a JSON answer', () => Response.json({ ok: true }), '/s/abc/data'],
    ['an error', () => new Response('x', { status: 500 }), '/s/abc'],
    ['an upper-case path', () => html(), '/S/ABC'],
  ] as const)('%s is not sent on and not indexed', (_label, make, pathname) => {
    const response = withSecurityHeaders(make(), { pathname })
    expect(guestHeaders(response)).toEqual(expected)
  })

  test.each(['origin', 'unsafe-url', 'no-referrer'])(
    'replaces a referrer policy set by the route (%s)',
    (policy) => {
      const response = withSecurityHeaders(
        new Response('x', { headers: { 'referrer-policy': policy } }),
        { pathname: '/s/abc' },
      )
      expect(guestHeaders(response)).toEqual(expected)
    },
  )

  test.each(['/', '/admin', '/s', '/sx/abc', '/api/auth/x'])(
    '%s keeps the default referrer policy and is not marked noindex',
    (pathname) => {
      const response = withSecurityHeaders(html(), { pathname })
      expect(response.headers.get('referrer-policy')).toBe(
        'strict-origin-when-cross-origin',
      )
      expect(response.headers.has('x-robots-tag')).toBe(false)
    },
  )

  test('no path given means no guest rule', () => {
    expect(withSecurityHeaders(html()).headers.has('x-robots-tag')).toBe(false)
  })
})
