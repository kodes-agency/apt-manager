import { describe, expect, test } from 'vitest'
import {
  BASE_PERMISSIONS_POLICY,
  NON_HTML_CSP,
  createNonce,
  cspFor,
} from './csp'

const NONCE = 'AAAAAAAAAAAAAAAAAAAAAA=='

/** The policy as a map of directive name to its sources. */
function directives(policy: string): Map<string, Array<string>> {
  return new Map(
    policy.split(';').map((directive) => {
      const [name = '', ...sources] = directive.trim().split(/\s+/)
      return [name, sources]
    }),
  )
}

describe('createNonce', () => {
  test('is at least 128 bits of base64', () => {
    const nonce = createNonce()
    expect(nonce).toMatch(/^[A-Za-z0-9+/]+={0,2}$/)
    expect(atob(nonce).length).toBeGreaterThanOrEqual(16)
  })

  test('is new every time', () => {
    const nonces = new Set(Array.from({ length: 100 }, createNonce))
    expect(nonces.size).toBe(100)
  })
})

describe('cspFor an app page', () => {
  const policy = directives(
    cspFor({ pathname: '/admin/login', nonce: NONCE }).contentSecurityPolicy,
  )

  test('runs only scripts from this origin or with the nonce', () => {
    expect(policy.get('script-src')).toEqual(["'self'", `'nonce-${NONCE}'`])
    expect(policy.get('default-src')).toEqual(["'self'"])
  })

  test('allows no inline styles, eval or plug-ins', () => {
    expect(policy.get('style-src')).toEqual(["'self'"])
    expect([...policy.values()].flat()).not.toContain("'unsafe-inline'")
    expect([...policy.values()].flat()).not.toContain("'unsafe-eval'")
    expect(policy.get('object-src')).toEqual(["'none'"])
  })

  test('talks only to this origin and may not be framed', () => {
    expect(policy.get('connect-src')).toEqual(["'self'"])
    expect(policy.get('img-src')).toEqual(["'self'", 'data:'])
    expect(policy.get('worker-src')).toEqual(["'self'"])
    expect(policy.get('frame-ancestors')).toEqual(["'none'"])
    expect(policy.get('base-uri')).toEqual(["'self'"])
    expect(policy.get('form-action')).toEqual(["'self'"])
  })

  test('keeps the camera off', () => {
    expect(
      cspFor({ pathname: '/admin/login', nonce: NONCE }).permissionsPolicy,
    ).toBe(BASE_PERMISSIONS_POLICY)
    expect(BASE_PERMISSIONS_POLICY).toContain('camera=()')
  })
})

describe('cspFor the guest check-in page', () => {
  const headers = cspFor({ pathname: '/s/abc123/check-in', nonce: NONCE })
  const policy = directives(headers.contentSecurityPolicy)

  test('adds WebAssembly for the text reader, keeping the nonce', () => {
    expect(policy.get('script-src')).toEqual([
      "'self'",
      `'nonce-${NONCE}'`,
      "'wasm-unsafe-eval'",
    ])
  })

  test('adds no blob: images or workers (the camera shows through video.srcObject)', () => {
    expect(policy.get('img-src')).toEqual(["'self'", 'data:'])
    expect(policy.get('worker-src')).toEqual(["'self'"])
    expect(policy.get('connect-src')).toEqual(["'self'"])
  })

  test('turns the camera on for this origin only', () => {
    expect(headers.permissionsPolicy).toContain('camera=(self)')
    expect(headers.permissionsPolicy).toContain('microphone=()')
    expect(headers.permissionsPolicy).not.toContain('camera=()')
  })

  test.each([
    ['another guest page', '/s/abc123'],
    ['a guest page that only starts like check-in', '/s/abc123/check-in-help'],
    ['check-in outside a guest link', '/check-in'],
    ['a nested path', '/s/abc123/x/check-in'],
  ])('is not used on %s', (_label, pathname) => {
    const other = cspFor({ pathname, nonce: NONCE })
    expect(other.contentSecurityPolicy).not.toContain('wasm-unsafe-eval')
    expect(other.permissionsPolicy).toBe(BASE_PERMISSIONS_POLICY)
  })

  test.each(['/s/abc123/Check-In', '/s/abc123/CHECK-IN/'])(
    'matches %s whatever the case, as the router does',
    (pathname) => {
      const other = cspFor({ pathname, nonce: NONCE })
      expect(other.contentSecurityPolicy).toContain('wasm-unsafe-eval')
      expect(other.permissionsPolicy).toContain('camera=(self)')
    },
  )

  test('also matches with a trailing slash', () => {
    expect(
      cspFor({ pathname: '/s/abc123/check-in/', nonce: NONCE })
        .contentSecurityPolicy,
    ).toContain('wasm-unsafe-eval')
  })
})

describe('cspFor input checks', () => {
  test.each([
    ['empty', ''],
    ['a quote that would end the source', "abc' 'unsafe-inline"],
    ['a semicolon that would start a directive', 'abc; script-src *'],
  ])('refuses a nonce that is %s', (_label, nonce) => {
    expect(() => cspFor({ pathname: '/', nonce })).toThrow()
  })
})

describe('NON_HTML_CSP', () => {
  test('loads nothing and carries no nonce', () => {
    const policy = directives(NON_HTML_CSP)
    expect(policy.get('default-src')).toEqual(["'none'"])
    expect(policy.get('frame-ancestors')).toEqual(["'none'"])
    expect(NON_HTML_CSP).not.toContain('nonce-')
  })
})
