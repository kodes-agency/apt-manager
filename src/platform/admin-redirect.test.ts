import { describe, expect, test } from 'vitest'
import { newId } from '#/shared/ids'
import { formerAdminRedirect } from './admin-redirect'
import { trustedOrigins } from './csrf'

const old = 'https://previous.example.test'
const current = 'https://current.example.test'
const env = {
  BETTER_AUTH_URL: current,
  PREVIOUS_ADMIN_ORIGIN: old,
  GUEST_ORIGIN: current,
}
const redirect = (url: string, method = 'GET') =>
  formerAdminRedirect(new Request(url, { method }), () => env)

describe('moving owner links', () => {
  test.each([
    '/',
    '/admin',
    '/admin/login',
    '/admin/problems',
    '/admin/settings',
    '/admin/security',
    '/admin/alerts',
    `/admin/stays/${newId()}`,
  ])('keeps %s on the new origin', (path) => {
    // At the app the edge has terminated TLS.
    const response = redirect(
      `http://previous.example.test${path}?unrelated=secret`,
    )
    expect(response?.status).toBe(307)
    expect(response?.headers.get('location')).toBe(current + path)
    expect(response?.headers.get('cache-control')).toBe('no-store')
    expect(response?.headers.get('referrer-policy')).toBe('no-referrer')
  })

  test('an old origin is never added to CSRF trust', () => {
    expect(trustedOrigins(env)).not.toContain(old)
  })

  test('only the configured host moves, once', () => {
    expect(redirect(old + '/admin', 'HEAD')?.headers.get('location')).toBe(
      current + '/admin',
    )
    expect(redirect(current + '/admin')).toBeNull()
    expect(
      redirect('https://previous.example.test.other.test/admin'),
    ).toBeNull()
    expect(redirect(old + ':8000/admin')).toBeNull()
    const before = new Request(old + '/admin')
    expect(
      formerAdminRedirect(before, () => ({ BETTER_AUTH_URL: current })),
    ).toBeNull()
    expect(
      formerAdminRedirect(before, () => ({ ...env, BETTER_AUTH_URL: old })),
    ).toBeNull()
    expect(
      formerAdminRedirect(new Request(old + '/'), () => ({
        ...env,
        GUEST_ORIGIN: 'https://stay.example.test',
      })),
    ).toBeNull()
  })

  test.each([
    '/healthz',
    '/api/auth/get-session',
    '/_serverFn/abc',
    '/s/example',
    '/webhooks/beds24',
    '/administer',
    '/admin/../s/example',
    '//untrusted.example.test',
  ])('leaves %s untouched', (path) => {
    expect(redirect(old + path)).toBeNull()
  })

  test.each(['OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE'])(
    'does not forward a %s request',
    (method) => {
      expect(redirect(old + '/admin', method)).toBeNull()
    },
  )
})
