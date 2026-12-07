// The app's auth instance: sign-up closed, created on first use (not at import, so builds need no secrets).
import { getDb } from '#/platform/db/client'
import { getEnv } from '#/platform/env'
import { createAuth } from './auth'
import type { Auth } from './auth'

let auth: Auth | null = null

export function getAuth(): Auth {
  if (!auth) {
    const env = getEnv()
    auth = createAuth(getDb(), {
      secret: env.BETTER_AUTH_SECRET,
      baseURL: env.BETTER_AUTH_URL,
    })
  }
  return auth
}
