import { describe, expect, test } from 'vitest'
import {
  SECURITY_HEADERS,
  cacheControlFor,
  withSecurityHeaders,
} from './security-headers'

describe('withSecurityHeaders', () => {
  test('adds every header to an error response', () => {
    const response = withSecurityHeaders(
      new Response('Not Found', { status: 404 }),
    )
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      expect(response.headers.get(name)).toBe(value)
    }
    expect(response.status).toBe(404)
  })

  test('keeps a header the route set itself', () => {
    const response = withSecurityHeaders(
      new Response('ok', { headers: { 'referrer-policy': 'no-referrer' } }),
    )
    expect(response.headers.get('referrer-policy')).toBe('no-referrer')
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
