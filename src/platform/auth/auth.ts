// Owner login (decision 78): one account, passkey first, an authenticator app (TOTP) or a recovery code as the
// backup after the password, sign-up closed. Server-only.
import { passkey } from '@better-auth/passkey'
import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { APIError, createAuthMiddleware } from 'better-auth/api'
import { twoFactor } from 'better-auth/plugins'
import { tanstackStartCookies } from 'better-auth/tanstack-start'
import { count } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import * as authSchema from '#/platform/db/auth-schema'

export const APP_NAME = 'Elegance Expo admin'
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
const SECOND_FACTOR_PATHS: ReadonlySet<string> = new Set([
  '/two-factor/verify-totp',
  '/two-factor/verify-backup-code',
])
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
}

export type AuthDatabase = NodePgDatabase<Record<string, unknown>>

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
  return betterAuth({
    appName: APP_NAME,
    secret: settings.secret,
    baseURL: settings.baseURL,
    database: drizzleAdapter(db, { provider: 'pg', schema: authSchema }),
    emailAndPassword: {
      enabled: true,
      disableSignUp: !isBootstrap,
      minPasswordLength: MIN_PASSWORD_LENGTH,
    },
    session: SESSION,
    disabledPaths: DISABLED_PATHS,
    hooks: { before: refuseTrustedDevices },
    databaseHooks: {
      user: { create: { before: async () => assertNoUserYet(db) } },
    },
    advanced: { ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] } },
    telemetry: { enabled: false },
    plugins: [
      twoFactor({ issuer: APP_NAME, skipVerificationOnEnable: isBootstrap }),
      passkey({
        rpID: hostname,
        rpName: APP_NAME,
        origin: settings.baseURL,
        authenticatorSelection: PASSKEY_AUTHENTICATOR,
      }),
      // Must stay last: copies cookies set by auth.api calls made inside server functions.
      tanstackStartCookies(),
    ],
  })
}

export type Auth = ReturnType<typeof createAuth>
