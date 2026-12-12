// P0.4 checks 5, 6 and 7 over HTTP against the production build: owner sign-in with a second factor, the admin
// server function refused without the owner's session, and cross-site requests refused. The server sees
// http://localhost while browsers send the https public origin, as behind Railway's edge (server-global-setup.ts).
import { beforeAll, describe, expect, inject, test } from 'vitest'
import { createCookieJar } from '../support/cookie-jar'
import type { CookieJar } from '../support/cookie-jar'
import { confirmedWebhook } from '../fixtures/beds24/webhook'
import { totpCode, wrongTotpCode } from '../support/totp'

const { url, origin, overviewFnId, owner, setupKey, webhookSecret } =
  inject('server')
const SIGN_IN_LIMIT = 3 // Better Auth's default: 3 sign-in tries per 10 s per client address
const CSRF_REFUSAL = 'Forbidden' // TanStack's CSRF middleware; Better Auth answers with JSON instead
const EVIL_ORIGIN = 'https://evil.example'

let lastIp = 0
/** Each test signs in from its own address, so Better Auth's per-address limits do not mix tests. */
const nextIp = () => `203.0.113.${++lastIp}`

function sameOrigin(jar: CookieJar, ip: string): Record<string, string> {
  return {
    origin,
    'sec-fetch-site': 'same-origin',
    cookie: jar.header(),
    'x-real-ip': ip,
  }
}

interface Reply {
  status: number
  text: string
  data: Record<string, unknown> | null
}

async function authPost(
  path: string,
  body: Record<string, unknown>,
  headers: Record<string, string>,
  jar?: CookieJar,
): Promise<Reply> {
  const response = await fetch(`${url}/api/auth${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
  jar?.store(response)
  const text = await response.text()
  const isJson = response.headers.get('content-type')?.includes('json') === true
  return {
    status: response.status,
    text,
    data: isJson && text ? JSON.parse(text) : null,
  }
}

function callOverview(headers: Record<string, string>): Promise<Response> {
  return fetch(`${url}/_serverFn/${overviewFnId}`, {
    headers: {
      'x-tsr-serverFn': 'true',
      accept: 'application/json',
      ...headers,
    },
  })
}

/** Password, then the code from the authenticator app; returns the jar with the owner's session. */
async function signInAsOwner(ip: string): Promise<CookieJar> {
  const jar = createCookieJar()
  const signIn = await authPost(
    '/sign-in/email',
    owner,
    sameOrigin(jar, ip),
    jar,
  )
  expect(signIn.data).toMatchObject({ twoFactorRedirect: true })
  const verified = await authPost(
    '/two-factor/verify-totp',
    { code: totpCode(setupKey) },
    sameOrigin(jar, ip),
    jar,
  )
  expect(verified.status).toBe(200)
  return jar
}

let ownerJar = createCookieJar()

beforeAll(async () => {
  ownerJar = await signInAsOwner(nextIp())
})

describe('check 5: owner sign-in', () => {
  test('the session cookie is a __Secure- cookie, as on the https domain', () => {
    expect(ownerJar.has('__Secure-better-auth.session_token')).toBe(true)
  })

  test('sign-up is not served', async () => {
    const result = await authPost(
      '/sign-up/email',
      {
        name: 'Someone',
        email: 'someone@example.test',
        password: 'another long password',
      },
      sameOrigin(createCookieJar(), nextIp()),
    )
    expect(result.status).toBe(404)
  })

  test('endpoints the owner screens do not use are not served, even with the owner session', async () => {
    const ip = nextIp()
    const unused: ReadonlyArray<[string, Record<string, unknown>]> = [
      [
        '/change-password',
        { currentPassword: owner.password, newPassword: 'x'.repeat(20) },
      ],
      ['/two-factor/generate-backup-codes', { password: owner.password }],
      ['/two-factor/disable', { password: owner.password }],
      ['/passkey/delete-passkey', { id: 'any' }],
    ]
    for (const [path, body] of unused) {
      const result = await authPost(path, body, sameOrigin(ownerJar, ip))
      expect(result.status, path).toBe(404)
    }
  })

  test('the password asks for the second factor, a wrong code is refused, the right one opens the admin', async () => {
    const ip = nextIp()
    const jar = createCookieJar()
    const signIn = await authPost(
      '/sign-in/email',
      owner,
      sameOrigin(jar, ip),
      jar,
    )
    expect(signIn.data).toMatchObject({ twoFactorRedirect: true })
    expect((await callOverview(sameOrigin(jar, ip))).status).toBe(401)

    const wrong = await authPost(
      '/two-factor/verify-totp',
      { code: wrongTotpCode(setupKey) },
      sameOrigin(jar, ip),
      jar,
    )
    expect(wrong.status).toBe(401)
    expect((await callOverview(sameOrigin(jar, ip))).status).toBe(401)

    const right = await authPost(
      '/two-factor/verify-totp',
      { code: totpCode(setupKey) },
      sameOrigin(jar, ip),
      jar,
    )
    expect(right.status).toBe(200)
    expect((await callOverview(sameOrigin(jar, ip))).status).toBe(200)
  })

  test('"trust this device" is refused', async () => {
    const ip = nextIp()
    const jar = createCookieJar()
    await authPost('/sign-in/email', owner, sameOrigin(jar, ip), jar)
    const result = await authPost(
      '/two-factor/verify-totp',
      { code: totpCode(setupKey), trustDevice: true },
      sameOrigin(jar, ip),
      jar,
    )
    expect(result.status).toBe(400)
    expect(jar.has('trust_device')).toBe(false)
  })

  test('repeated wrong passwords from one address are slowed down, and only that address', async () => {
    const ip = nextIp()
    const statuses: number[] = []
    for (let attempt = 0; attempt <= SIGN_IN_LIMIT; attempt += 1) {
      const result = await authPost(
        '/sign-in/email',
        { email: owner.email, password: `wrong password ${attempt}` },
        sameOrigin(createCookieJar(), ip),
      )
      statuses.push(result.status)
    }
    expect(statuses).toEqual([
      ...Array.from({ length: SIGN_IN_LIMIT }, () => 401),
      429,
    ])

    const otherAddress = await authPost(
      '/sign-in/email',
      { email: owner.email, password: 'wrong password again' },
      sameOrigin(createCookieJar(), nextIp()),
    )
    expect(otherAddress.status).toBe(401)
  })
})

describe('check 6: admin server function', () => {
  test('the admin page sends a visitor without a session to sign-in', async () => {
    const response = await fetch(`${url}/admin`, { redirect: 'manual' })
    expect(response.status).toBe(307)
    expect(response.headers.get('location')).toMatch(/\/admin\/login$/)
  })

  test('the admin page renders on the server for the owner', async () => {
    const response = await fetch(`${url}/admin`, {
      headers: { cookie: ownerJar.header() },
      redirect: 'manual',
    })
    expect(response.status).toBe(200)
    const html = await response.text()
    expect(html).toContain('Signed in as')
    expect(html).toContain(owner.email)
  })

  test('a call without a session is refused, and says nothing about the owner', async () => {
    const response = await callOverview(sameOrigin(createCookieJar(), nextIp()))
    expect(response.status).toBe(401)
    expect(await response.text()).not.toContain(owner.email)
  })

  test('a call from a guest page without the owner session is refused', async () => {
    const response = await callOverview({
      ...sameOrigin(createCookieJar(), nextIp()),
      referer: `${origin}/s/some-guest-token`,
    })
    expect(response.status).toBe(401)
  })

  test('a made-up session cookie is refused', async () => {
    const response = await callOverview({
      ...sameOrigin(createCookieJar(), nextIp()),
      cookie: '__Secure-better-auth.session_token=forged.value',
    })
    expect(response.status).toBe(401)
  })

  test('the owner session works', async () => {
    const response = await callOverview(sameOrigin(ownerJar, nextIp()))
    expect(response.status).toBe(200)
    expect(await response.text()).toContain(owner.email)
  })
})

describe('check 7: CSRF', () => {
  test('a cross-site call to the admin server function is refused, even with the owner session', async () => {
    const response = await callOverview({
      ...sameOrigin(ownerJar, nextIp()),
      origin: EVIL_ORIGIN,
      'sec-fetch-site': 'cross-site',
    })
    expect(response.status).toBe(403)
    expect(await response.text()).toBe(CSRF_REFUSAL)
  })

  test('the middleware refuses a cross-site POST that Better Auth alone would let through', async () => {
    // Our own origin, so Better Auth's origin check passes; only Sec-Fetch-Site says cross-site.
    const result = await authPost('/sign-in/email', owner, {
      origin,
      'sec-fetch-site': 'cross-site',
      'x-real-ip': nextIp(),
    })
    expect(result.status).toBe(403)
    expect(result.text).toBe(CSRF_REFUSAL)
  })

  test('without Sec-Fetch-Site (older browsers), a foreign Origin is refused', async () => {
    const result = await authPost('/sign-in/email', owner, {
      origin: EVIL_ORIGIN,
      'x-real-ip': nextIp(),
    })
    expect(result.status).toBe(403)
    expect(result.text).toBe(CSRF_REFUSAL)
  })

  test('without Sec-Fetch-Site, the public origin is accepted although the server sees http://localhost', async () => {
    const result = await authPost(
      '/sign-in/email',
      { email: owner.email, password: 'wrong password' },
      { origin, 'x-real-ip': nextIp() },
    )
    expect(result.status).toBe(401) // reached Better Auth: wrong password, not a CSRF refusal
  })

  test('webhooks skip the CSRF check and are judged by their secret', async () => {
    const post = (secret: string, body: unknown = confirmedWebhook) =>
      fetch(`${url}/webhooks/beds24`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-webhook-secret': secret,
          origin: EVIL_ORIGIN,
          'sec-fetch-site': 'cross-site',
        },
        body: JSON.stringify(body),
      })
    expect((await post('wrong-secret')).status).toBe(401)
    expect((await post(webhookSecret)).status).toBe(200)
    // Only the ID is trusted as a lookup key. Other fields come from the API.
    expect((await post(webhookSecret, { booking: { id: 1 } })).status).toBe(200)
    expect((await post(webhookSecret, { booking: { id: -1 } })).status).toBe(
      400,
    )
    expect((await post(webhookSecret, { booking: {} })).status).toBe(400)
  })
})

describe('security headers', () => {
  test.each([
    ['a page', '/admin/login', 200],
    ['a missing page', '/no-such-page', 404],
    ['an auth endpoint that is not served', '/api/auth/ok', 404],
  ])('are on %s', async (_label, path, status) => {
    const response = await fetch(`${url}${path}`)
    expect(response.status).toBe(status)
    expect(response.headers.get('x-frame-options')).toBe('DENY')
    expect(response.headers.get('content-security-policy')).toContain(
      "frame-ancestors 'none'",
    )
    expect(response.headers.get('strict-transport-security')).toContain(
      'max-age=',
    )
  })

  test('admin pages, auth answers and server function results say no-store; guest pages are checked each time', async () => {
    const noStore = async (path: string, init?: RequestInit) =>
      (await fetch(`${url}${path}`, init)).headers.get('cache-control')
    expect(await noStore('/admin/login')).toBe('no-store')
    expect(await noStore('/api/auth/get-session')).toBe('no-store')
    expect(
      await noStore(`/_serverFn/${overviewFnId}`, {
        headers: sameOrigin(createCookieJar(), nextIp()),
      }),
    ).toBe('no-store')
    expect(await noStore('/offline-check')).toBe('private, no-cache')
  })

  test('are on a refused server function call', async () => {
    const response = await callOverview(sameOrigin(createCookieJar(), nextIp()))
    expect(response.status).toBe(401)
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
  })
})
