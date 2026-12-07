// Creates the one owner account with the authenticator app already on, so the password never opens a session by
// itself. All or nothing: if a step after sign-up fails, the account is removed again. Server-only.
import { eq } from 'drizzle-orm'
import { session, user } from '#/platform/db/auth-schema'
import type { Auth, AuthDatabase } from './auth'

export interface OwnerInput {
  readonly email: string
  readonly password: string
  readonly name?: string
}

export interface OwnerSecondFactor {
  /** otpauth:// link for an authenticator app */
  readonly totpURI: string
  /** The same secret, to type in by hand */
  readonly setupKey: string
  readonly recoveryCodes: readonly string[]
}

/** Cookies from Set-Cookie headers, as a Cookie request header. */
function cookieHeader(headers: Headers): string {
  return headers
    .getSetCookie()
    .map((line) => line.split(';')[0])
    .join('; ')
}

/**
 * @param bootstrapAuth an instance made with `ownerBootstrap: true`; it turns the authenticator app on at once.
 */
export async function createOwner(
  bootstrapAuth: Auth,
  db: AuthDatabase,
  input: OwnerInput,
): Promise<OwnerSecondFactor> {
  const signedUp = await bootstrapAuth.api.signUpEmail({
    body: {
      name: input.name ?? 'Owner',
      email: input.email,
      password: input.password,
    },
    returnHeaders: true,
  })
  const ownerId = signedUp.response.user.id
  try {
    const enabled = await bootstrapAuth.api.enableTwoFactor({
      body: { password: input.password, method: 'totp' },
      headers: new Headers({ cookie: cookieHeader(signedUp.headers) }),
    })
    if (enabled.method !== 'totp') throw new Error('TOTP was not set up')
    const setupKey = new URL(enabled.totpURI).searchParams.get('secret')
    if (!setupKey) throw new Error('No setup key in the TOTP link')
    // The sign-up session ends here: the first real sign-in asks for the second factor.
    await db.delete(session).where(eq(session.userId, ownerId))
    return {
      totpURI: enabled.totpURI,
      setupKey,
      recoveryCodes: enabled.backupCodes,
    }
  } catch (error: unknown) {
    await db.delete(user).where(eq(user.id, ownerId)) // sessions, account and TOTP go with it (cascade)
    throw error
  }
}
