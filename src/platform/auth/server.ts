// The app's auth instance: sign-up closed, created on first use (not at import, so builds need no secrets).
import { getDb } from '#/platform/db/client'
import { getEnv } from '#/platform/env'
import { createAuth } from './auth'
import type { Auth } from './auth'

let auth: Auth | null = null

/** False while OWNER_SECOND_FACTOR=off: the password alone signs the owner in (testing only). */
export function isSecondFactorRequired(): boolean {
  return getEnv().OWNER_SECOND_FACTOR !== 'off'
}

export function getAuth(): Auth {
  if (!auth) {
    const env = getEnv()
    auth = createAuth(getDb(), {
      secret: env.BETTER_AUTH_SECRET,
      baseURL: env.BETTER_AUTH_URL,
      requireSecondFactor: isSecondFactorRequired(),
    })
  }
  return auth
}
