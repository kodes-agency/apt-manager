// P0.4 check 5 on the server side: one owner, sign-up closed, the password always needs a second factor, the TOTP
// secret and recovery codes are encrypted at rest. Passkeys need a real authenticator: checked on the owner's phone.
import { count, eq, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, beforeAll, describe, expect, inject, test, vi } from 'vitest'
import * as authSchema from '#/platform/db/auth-schema'
import { createCookieJar } from '../../../test/support/cookie-jar'
import type { CookieJar } from '../../../test/support/cookie-jar'
import {
  base32Decode,
  totpCode,
  wrongTotpCode,
} from '../../../test/support/totp'
import { createAuth } from './auth'
import type { Auth } from './auth'
import { createOwner } from './create-owner'
import type { OwnerSecondFactor } from './create-owner'
import { checkOwnerAccess } from './owner-access'

const BASE_URL = 'https://admin.example.com'
const SETTINGS = { secret: 'test-secret-'.repeat(6), baseURL: BASE_URL }
const OWNER = {
  email: 'owner@example.test',
  password: 'a long test password 1',
}
const STALE_SESSION_AGE = '11 minutes' // freshAge is 10 minutes

const db = drizzle(inject('databaseUrl'), { schema: authSchema })
const app = createAuth(db, SETTINGS)
const bootstrap = createAuth(db, { ...SETTINGS, ownerBootstrap: true })

// The sign-in limits are on here as in production, so each call comes from its own address unless a test picks one.
let lastIp = 0
const nextIp = (): string => `192.0.2.${(lastIp = (lastIp % 250) + 1)}`

async function call(
  auth: Auth,
  path: string,
  jar: CookieJar,
  body?: Record<string, unknown>,
  ip: string = nextIp(),
): Promise<{ status: number; data: Record<string, unknown> | null }> {
  const response = await auth.handler(
    new Request(`${BASE_URL}/api/auth${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        'content-type': 'application/json',
        origin: BASE_URL,
        cookie: jar.header(),
        'x-real-ip': ip,
      },
      body: body ? JSON.stringify(body) : undefined,
    }),
  )
  jar.store(response)
  const isJson = response.headers.get('content-type')?.includes('json') === true
  return {
    status: response.status,
    data: isJson ? await response.json() : null,
  }
}

async function currentSession(jar: CookieJar) {
  return app.api.getSession({ headers: new Headers({ cookie: jar.header() }) })
}

async function userCount(): Promise<number> {
  const [row] = await db.select({ rows: count() }).from(authSchema.user)
  return row.rows
}

async function sessionCount(): Promise<number> {
  const [row] = await db.select({ rows: count() }).from(authSchema.session)
  return row.rows
}

/** Password, then a recovery code; returns the jar holding the owner's session. */
async function signInWithRecoveryCode(code: string): Promise<CookieJar> {
  const jar = createCookieJar()
  await call(app, '/sign-in/email', jar, OWNER)
  const verified = await call(app, '/two-factor/verify-backup-code', jar, {
    code,
  })
  expect(verified.status).toBe(200)
  return jar
}

let secondFactor: OwnerSecondFactor

beforeAll(async () => {
  await db.delete(authSchema.user)
  await db.delete(authSchema.verification)
})

afterAll(async () => {
  await db.delete(authSchema.user)
  await db.$client.end()
})

describe('owner account', () => {
  test('the app refuses sign-up while there is no owner yet', async () => {
    const result = await call(app, '/sign-up/email', createCookieJar(), {
      ...OWNER,
      name: 'Someone',
    })
    expect(result.status).toBe(400)
    expect(result.data).toMatchObject({
      code: 'EMAIL_PASSWORD_SIGN_UP_DISABLED',
    })
    expect(await userCount()).toBe(0)
  })

  test('a failure after sign-up leaves no account behind', async () => {
    const enable = vi
      .spyOn(bootstrap.api, 'enableTwoFactor')
      .mockRejectedValueOnce(new Error('forced failure'))
    try {
      await expect(createOwner(bootstrap, db, OWNER)).rejects.toThrow(
        'forced failure',
      )
    } finally {
      enable.mockRestore()
    }
    expect(await userCount()).toBe(0)
  })

  test('createOwner makes the owner with the authenticator app on, and no session', async () => {
    secondFactor = await createOwner(bootstrap, db, OWNER)
    expect(secondFactor.totpURI).toMatch(/^otpauth:\/\/totp\//)
    expect(secondFactor.recoveryCodes.length).toBeGreaterThanOrEqual(8)
    const [owner] = await db.select().from(authSchema.user)
    expect(owner.twoFactorEnabled).toBe(true)
    expect(await sessionCount()).toBe(0)
  })

  test('a second account is refused by the app and by the database', async () => {
    await expect(
      createOwner(bootstrap, db, { ...OWNER, email: 'second@example.test' }),
    ).rejects.toThrow('Sign-up is closed.')
    await expect(
      db.insert(authSchema.user).values({
        id: 'second',
        name: 'Second',
        email: 'second@example.test',
      }),
    ).rejects.toThrow()
    expect(await userCount()).toBe(1)
  })

  test('the TOTP secret and the recovery codes are stored encrypted', async () => {
    const rows = await db.select().from(authSchema.twoFactor)
    expect(rows).toHaveLength(1)
    const [stored] = rows
    // The library keeps the raw secret; the setup key is its base32 form. Neither may be stored readable.
    const rawSecret = base32Decode(secondFactor.setupKey).toString('utf8')
    expect(rawSecret.length).toBeGreaterThan(0)
    expect(stored.secret).not.toContain(rawSecret)
    expect(stored.secret).not.toContain(secondFactor.setupKey)
    for (const code of secondFactor.recoveryCodes) {
      expect(stored.backupCodes).not.toContain(code)
    }
  })
})

describe('signing in', () => {
  test('the very first password sign-in already asks for the second factor', async () => {
    const jar = createCookieJar()
    const result = await call(app, '/sign-in/email', jar, OWNER)
    expect(result.data).toMatchObject({ twoFactorRedirect: true })
    expect(await currentSession(jar)).toBeNull()

    const wrong = await call(app, '/two-factor/verify-totp', jar, {
      code: wrongTotpCode(secondFactor.setupKey),
    })
    expect(wrong.status).toBe(401)
    expect(await currentSession(jar)).toBeNull()

    const right = await call(app, '/two-factor/verify-totp', jar, {
      code: totpCode(secondFactor.setupKey),
    })
    expect(right.status).toBe(200)
    expect(checkOwnerAccess(await currentSession(jar)).ok).toBe(true)
  })

  test('a recovery code works once', async () => {
    const [code] = secondFactor.recoveryCodes
    await signInWithRecoveryCode(code)

    const second = createCookieJar()
    await call(app, '/sign-in/email', second, OWNER)
    const reused = await call(app, '/two-factor/verify-backup-code', second, {
      code,
    })
    expect(reused.status).toBe(401)
    expect(await currentSession(second)).toBeNull()
  })

  test('the authenticator app cannot be turned off', async () => {
    const jar = createCookieJar()
    await call(app, '/sign-in/email', jar, OWNER)
    await call(app, '/two-factor/verify-totp', jar, {
      code: totpCode(secondFactor.setupKey),
    })
    expect(checkOwnerAccess(await currentSession(jar)).ok).toBe(true)

    const result = await call(app, '/two-factor/disable', jar, {
      password: OWNER.password,
    })
    expect(result.status).toBe(404)
    const [owner] = await db.select().from(authSchema.user)
    expect(owner.twoFactorEnabled).toBe(true)
  })

  test('adding a passkey needs a sign-in from the last 10 minutes', async () => {
    const jar = await signInWithRecoveryCode(secondFactor.recoveryCodes[1])
    const fresh = await call(app, '/passkey/generate-register-options', jar)
    expect(fresh.status).toBe(200)

    // Freshness counts from the sign-in (createdAt); a recent refresh (updatedAt) must not extend it.
    const signedIn = await currentSession(jar)
    expect(signedIn).not.toBeNull()
    await db
      .update(authSchema.session)
      .set({ createdAt: sql`now() - ${STALE_SESSION_AGE}::interval` })
      .where(eq(authSchema.session.id, signedIn!.session.id))
    const stale = await call(app, '/passkey/generate-register-options', jar)
    expect(stale.status).toBe(403)
  })
})

describe('rate limits', () => {
  // Set explicitly, so they hold whatever NODE_ENV says (this test runs with NODE_ENV=test).
  test.each([
    ['password sign-in', '/sign-in/email', { ...OWNER, password: 'wrong' }],
    ['authenticator code', '/two-factor/verify-totp', { code: '000000' }],
    ['recovery code', '/two-factor/verify-backup-code', { code: 'wrong' }],
  ])(
    'a fourth %s try from one address within 10 s is refused, and other addresses are not',
    async (_name, path, body) => {
      const ip = nextIp()
      const statuses: number[] = []
      for (let attempt = 0; attempt < 4; attempt += 1) {
        statuses.push(
          (await call(app, path, createCookieJar(), body, ip)).status,
        )
      }
      expect(statuses.slice(0, 3)).not.toContain(429)
      expect(statuses[3]).toBe(429)
      expect((await call(app, path, createCookieJar(), body)).status).not.toBe(
        429,
      )
    },
  )
})

describe('second-factor lockout per account', () => {
  async function failSecondFactor(jar: CookieJar, path: string) {
    const code =
      path === '/two-factor/verify-totp'
        ? wrongTotpCode(secondFactor.setupKey)
        : 'wrong-code'
    return (await call(app, path, jar, { code })).status
  }

  test('ten wrong codes in a row, from any addresses and either factor, lock it in the database for 15 minutes', async () => {
    const failures: number[] = []
    // Two sign-ins, five wrong codes each (one challenge takes at most five), every request from a new address.
    for (let challenge = 0; challenge < 2; challenge += 1) {
      const jar = createCookieJar()
      await call(app, '/sign-in/email', jar, OWNER)
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const path =
          attempt % 2 === 0
            ? '/two-factor/verify-totp'
            : '/two-factor/verify-backup-code'
        failures.push(await failSecondFactor(jar, path))
      }
    }
    expect(failures).not.toContain(200)
    expect(failures).not.toContain(429)

    // A new server (a restart) still refuses the right code: the count is kept in the database.
    const restarted = createAuth(db, SETTINGS)
    const jar = createCookieJar()
    await call(restarted, '/sign-in/email', jar, OWNER)
    const locked = await call(restarted, '/two-factor/verify-totp', jar, {
      code: totpCode(secondFactor.setupKey),
    })
    expect(locked.status).toBe(429)
    expect(await currentSession(jar)).toBeNull()
    const [row] = await db
      .select({ lockedUntil: authSchema.twoFactor.lockedUntil })
      .from(authSchema.twoFactor)
    const lockMinutes =
      ((row.lockedUntil?.getTime() ?? 0) - Date.now()) / 60_000
    expect(lockMinutes).toBeGreaterThan(14)
    expect(lockMinutes).toBeLessThanOrEqual(15)

    // Once the lock has passed, the right code signs in and the count starts again.
    await db
      .update(authSchema.twoFactor)
      .set({ lockedUntil: sql`now() - interval '1 second'` })
    const after = createCookieJar()
    await call(app, '/sign-in/email', after, OWNER)
    const verified = await call(app, '/two-factor/verify-totp', after, {
      code: totpCode(secondFactor.setupKey),
    })
    expect(verified.status).toBe(200)
    const [reset] = await db
      .select({ failures: authSchema.twoFactor.failedVerificationCount })
      .from(authSchema.twoFactor)
    expect(reset.failures).toBe(0)
  })
})

describe('with the second factor switched off (OWNER_SECOND_FACTOR=off)', () => {
  const passwordOnly = createAuth(db, {
    ...SETTINGS,
    requireSecondFactor: false,
  })

  async function signInPasswordOnly(): Promise<CookieJar> {
    const jar = createCookieJar()
    const result = await call(passwordOnly, '/sign-in/email', jar, OWNER)
    expect(result.status).toBe(200)
    expect(result.data).not.toHaveProperty('twoFactorRedirect')
    return jar
  }

  test('the password alone signs in, and switching it back on needs no new set-up', async () => {
    const jar = await signInPasswordOnly()
    const session = await passwordOnly.api.getSession({
      headers: new Headers({ cookie: jar.header() }),
    })
    expect(checkOwnerAccess(session, { requireSecondFactor: false }).ok).toBe(
      true,
    )

    // The authenticator app and the recovery codes are left as they were, so the app asks for the code again.
    const [owner] = await db.select().from(authSchema.user)
    expect(owner.twoFactorEnabled).toBe(true)
    const again = await call(app, '/sign-in/email', createCookieJar(), OWNER)
    expect(again.data).toMatchObject({ twoFactorRedirect: true })
  })

  test('a session made with the password alone is refused once it is switched back on', async () => {
    const jar = await signInPasswordOnly()
    expect(await currentSession(jar)).toBeNull()
  })

  test('a session made with the second factor does not carry over to the switched-off server', async () => {
    const jar = await signInWithRecoveryCode(secondFactor.recoveryCodes[2])
    const session = await passwordOnly.api.getSession({
      headers: new Headers({ cookie: jar.header() }),
    })
    expect(session).toBeNull()
  })

  test('no passkey can be added, so none can skip the code once it is back on', async () => {
    const jar = await signInPasswordOnly()
    const options = await call(
      passwordOnly,
      '/passkey/generate-register-options',
      jar,
    )
    expect(options.status).toBe(404)
    const registration = await call(
      passwordOnly,
      '/passkey/verify-registration',
      jar,
      { response: {} },
    )
    expect(registration.status).toBe(404)
    const [row] = await db.select({ rows: count() }).from(authSchema.passkey)
    expect(row.rows).toBe(0)
  })
})
