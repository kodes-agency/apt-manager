// Owner login (decision 78): one account, passkey first, an authenticator app (TOTP) or a recovery code as the
// backup after the password, sign-up closed. OWNER_SECOND_FACTOR=off (testing only) drops the code step. Server-only.
import { hkdfSync } from 'node:crypto'
import { passkey } from '@better-auth/passkey'
import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { APIError, createAuthMiddleware } from 'better-auth/api'
import { twoFactor } from 'better-auth/plugins'
import { tanstackStartCookies } from 'better-auth/tanstack-start'
import { count } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import * as authSchema from '#/platform/db/auth-schema'
import { AUTH_APP_NAME } from '#/shared/brand'

export const MIN_PASSWORD_LENGTH = 12
// Railway's edge puts the client address in X-Real-IP; the rate limits key on it.
const CLIENT_IP_HEADER = 'x-real-ip'
const DAY_SECONDS = 24 * 60 * 60
const SESSION = {
  expiresIn: 7 * DAY_SECONDS,
  updateAge: DAY_SECONDS,
  // Adding a passkey needs a sign-in from the last 10 minutes (the other sensitive endpoints are not served;
  // see http-allowlist.ts).
  freshAge: 10 * 60,
} as const
// The authenticator app stays on: turning it off would let the password alone open a session.
const DISABLED_PATHS = ['/two-factor/disable']
// While the second factor is switched off a passkey added with the password alone would still skip the code once it
// is back on, so adding one is refused.
const PASSKEY_REGISTRATION_PATHS = [
  '/passkey/generate-register-options',
  '/passkey/verify-registration',
]
const SECRET_BYTES = 32
const PASSWORD_ONLY_SECRET_PURPOSE = 'auth.password_only_sessions'
const SECOND_FACTOR_PATHS: ReadonlySet<string> = new Set([
  '/two-factor/verify-totp',
  '/two-factor/verify-backup-code',
])
/**
 * Better Auth turns its limits on only when NODE_ENV is 'production', so they are switched on here instead, wherever
 * the app runs. The rules are the library's own, written out so an upgrade cannot loosen them: 3 tries per 10 s per
 * address and per path, so the password sign-in, the authenticator code and the recovery code each have their own 3.
 * Other paths keep the library's rules (100 per 10 s; a passkey sign-in needs the device itself). Kept in memory: there
 * is one container, and a restart only forgets the counts. The per-account cap is `SECOND_FACTOR_LOCKOUT`.
 */
const RATE_LIMIT = {
  enabled: true,
  storage: 'memory',
  window: 10,
  max: 100,
  customRules: {
    '/sign-in/*': { window: 10, max: 3 },
    '/two-factor/*': { window: 10, max: 3 },
  },
} as const
/**
 * The cap that does not depend on the address: 10 wrong codes in a row, authenticator and recovery codes together,
 * lock the second factor for 15 minutes, whatever addresses they came from. The count is kept in the database
 * (`auth_two_factor.failed_verification_count`, `locked_until`), so a restart does not clear it, and a right code
 * resets it. These are the library's defaults, written out so an upgrade cannot loosen them. Each sign-in also allows
 * at most 5 codes before the password is needed again.
 */
const SECOND_FACTOR_LOCKOUT = {
  enabled: true,
  maxFailedAttempts: 10,
  durationSeconds: 15 * 60,
} as const
// A passkey replaces the password and the code, so it must check the person (Face ID, fingerprint or PIN).
const PASSKEY_AUTHENTICATOR = {
  userVerification: 'required',
  residentKey: 'required',
} as const

/** "Trust this device" would let the password alone sign in for 30 days, so it is refused. */
const refuseTrustedDevices = createAuthMiddleware(async (ctx) => {
  const body: unknown = ctx.body
  const asksToTrust =
    typeof body === 'object' &&
    body !== null &&
    'trustDevice' in body &&
    body.trustDevice === true
  if (SECOND_FACTOR_PATHS.has(ctx.path) && asksToTrust) {
    throw new APIError('BAD_REQUEST', {
      message: 'Trusting a device is turned off.',
    })
  }
})

export interface AuthSettings {
  readonly secret: string
  /** Bare origin, e.g. https://web-production-c6c3c1bf.up.railway.app */
  readonly baseURL: string
  /**
   * Only for createOwner (the bootstrap script and tests): sign-up allowed, and the authenticator app is on as
   * soon as it is set up, so the password never opens a session on its own. The app always runs without it.
   */
  readonly ownerBootstrap?: boolean
  /**
   * False while OWNER_SECOND_FACTOR=off (testing only): the authenticator app is left out, so the password alone
   * signs in; sessions are signed with a derived secret and adding a passkey is refused, so nothing made meanwhile
   * outlives the switch. The app's secret and the recovery codes stay stored, so switching it back on needs no new
   * set-up. Default true; the bootstrap always has it, because it sets the app up.
   */
  readonly requireSecondFactor?: boolean
}

export type AuthDatabase = NodePgDatabase<Record<string, unknown>>

/**
 * The signing secret while the second factor is switched off, derived from the real one. Session cookies made with
 * the password alone then fail the signature check once it is back on, so none outlives the switch; the owner signs
 * in again after each change. Nothing else signed or encrypted with the secret is used while it is off.
 */
function passwordOnlySecret(secret: string): string {
  return Buffer.from(
    hkdfSync(
      'sha256',
      secret,
      Buffer.alloc(0),
      PASSWORD_ONLY_SECRET_PURPOSE,
      SECRET_BYTES,
    ),
  ).toString('hex')
}

/** Refuses a second account, whatever path tries to create it (the database refuses it too). */
async function assertNoUserYet(db: AuthDatabase): Promise<void> {
  const [row] = await db.select({ users: count() }).from(authSchema.user)
  if (row.users > 0) {
    throw new APIError('FORBIDDEN', { message: 'Sign-up is closed.' })
  }
}

export function createAuth(db: AuthDatabase, settings: AuthSettings) {
  const { hostname } = new URL(settings.baseURL)
  const isBootstrap = settings.ownerBootstrap === true
  const requiresSecondFactor =
    isBootstrap || settings.requireSecondFactor !== false
  const secondFactorPlugins = requiresSecondFactor
    ? [
        twoFactor({
          issuer: AUTH_APP_NAME,
          skipVerificationOnEnable: isBootstrap,
          accountLockout: SECOND_FACTOR_LOCKOUT,
        }),
      ]
    : []
  return betterAuth({
    appName: AUTH_APP_NAME,
    secret: requiresSecondFactor
      ? settings.secret
      : passwordOnlySecret(settings.secret),
    baseURL: settings.baseURL,
    database: drizzleAdapter(db, { provider: 'pg', schema: authSchema }),
    emailAndPassword: {
      enabled: true,
      disableSignUp: !isBootstrap,
      minPasswordLength: MIN_PASSWORD_LENGTH,
    },
    session: SESSION,
    disabledPaths: requiresSecondFactor
      ? DISABLED_PATHS
      : [...DISABLED_PATHS, ...PASSKEY_REGISTRATION_PATHS],
    hooks: { before: refuseTrustedDevices },
    databaseHooks: {
      user: { create: { before: async () => assertNoUserYet(db) } },
    },
    rateLimit: RATE_LIMIT,
    advanced: { ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] } },
    telemetry: { enabled: false },
    plugins: [
      ...secondFactorPlugins,
      passkey({
        rpID: hostname,
        rpName: AUTH_APP_NAME,
        origin: settings.baseURL,
        authenticatorSelection: PASSKEY_AUTHENTICATOR,
      }),
      // Must stay last: copies cookies set by auth.api calls made inside server functions.
      tanstackStartCookies(),
    ],
  })
}

export type Auth = ReturnType<typeof createAuth>
