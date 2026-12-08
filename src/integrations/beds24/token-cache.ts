// The Beds24 access token: GET /authentication/token with the `refreshToken` header gives `{ token, expiresIn }`
// (24 h). Kept in memory and in the token store until REFRESH_MARGIN_MS before it expires; concurrent callers share
// one refresh. Fetching a token costs credits, and each fetch also keeps the refresh token alive (it dies after 30
// days unused). The token and the refresh token are never logged or put into errors.
import { z } from 'zod'
import type { SourceError } from '#/modules/stays'
import { requestJson } from '#/platform/http'
import { logError } from '#/platform/log'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import {
  BEDS24_SERVICE,
  REFRESH_TOKEN_HEADER,
  apiUrl,
  sourceError,
  sourceErrorOf,
} from './api'
import type { Beds24CallBudget, Beds24HttpDeps } from './api'
import type { AccessToken, TokenStore } from './token-store'

/** A token this close to its expiry is replaced, so a call never starts with a token about to die. */
export const REFRESH_MARGIN_MS = 5 * 60_000
/** After Beds24 refuses the refresh token, calls fail fast for this long instead of asking again (and paying credits). */
export const REFUSAL_MEMORY_MS = 15 * 60_000
const MS_PER_SECOND = 1_000
const MAX_EXPIRES_IN_SECONDS = 90 * 86_400

export interface TokenCacheOptions extends Beds24HttpDeps {
  readonly refreshToken: string
  readonly store: TokenStore
  readonly now: () => Date
  /**
   * Time limit and retries of the token fetch: the source's own call budget, so a source with SHORT_CALL_BUDGET
   * (used under the stay's link lock) never waits longer for a token than for the call itself (review D2).
   */
  readonly budget?: Beds24CallBudget
}

export interface TokenCache {
  readonly get: () => Promise<Result<string, SourceError>>
  /** Beds24 refused this token (401): drop it, so the next `get` fetches a new one. */
  readonly invalidate: (token: string) => void
}

const tokenReplySchema = z.object({
  token: z.string().min(1),
  expiresIn: z.number().int().positive().max(MAX_EXPIRES_IN_SECONDS),
})
const refusedReplySchema = z.looseObject({ success: z.literal(false) })

const REFUSED = sourceError('unauthorized', 'Beds24 refused the refresh token')

async function fetchToken(
  options: TokenCacheOptions,
): Promise<Result<AccessToken, SourceError>> {
  if (options.refreshToken === '') return err(REFUSED)
  const reply = await requestJson(
    apiUrl('/authentication/token'),
    {
      method: 'GET',
      headers: { [REFRESH_TOKEN_HEADER]: options.refreshToken },
    },
    {
      service: BEDS24_SERVICE,
      fetchImpl: options.fetchImpl,
      sleep: options.sleep,
      ...options.budget,
    },
  )
  if (!reply.ok) {
    const failure = reply.error
    const refused =
      failure.kind === 'status' && [400, 401, 403].includes(failure.status)
    return err(refused ? REFUSED : sourceErrorOf(failure))
  }
  const parsed = tokenReplySchema.safeParse(reply.value.body)
  if (parsed.success) {
    const expiresAt = new Date(
      options.now().getTime() + parsed.data.expiresIn * MS_PER_SECOND,
    )
    return ok({ token: parsed.data.token, expiresAt })
  }
  if (refusedReplySchema.safeParse(reply.value.body).success) {
    return err(REFUSED)
  }
  return err(sourceError('invalid_response', 'Beds24 sent no usable token'))
}

async function safely<T>(action: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await action()
  } catch (error) {
    logError('beds24_token_store_failed', error)
    return fallback
  }
}

export function createTokenCache(options: TokenCacheOptions): TokenCache {
  let current: AccessToken | null = null
  let rejected: string | null = null
  let refusedUntil = 0
  let pending: Promise<Result<string, SourceError>> | null = null

  const isFresh = (t: AccessToken | null): t is AccessToken =>
    t !== null &&
    t.token !== rejected &&
    t.expiresAt.getTime() - options.now().getTime() > REFRESH_MARGIN_MS

  async function load(): Promise<Result<string, SourceError>> {
    const stored = await safely(() => options.store.get(), null)
    if (isFresh(stored)) {
      current = stored
      return ok(stored.token)
    }
    // A refused refresh token is not asked again until the memory runs out. A fresh token in the store (checked
    // above) or a new cache (new config) ends it earlier.
    if (options.now().getTime() < refusedUntil) return err(REFUSED)
    const fetched = await fetchToken(options)
    if (!fetched.ok) {
      if (fetched.error === REFUSED) {
        refusedUntil = options.now().getTime() + REFUSAL_MEMORY_MS
      }
      return fetched
    }
    refusedUntil = 0
    // A token fresh from Beds24 is trusted even if it equals the one refused before.
    rejected = null
    current = fetched.value
    await safely(() => options.store.set(fetched.value), undefined)
    return ok(fetched.value.token)
  }

  return Object.freeze({
    get(): Promise<Result<string, SourceError>> {
      if (isFresh(current)) return Promise.resolve(ok(current.token))
      pending ??= load().finally(() => {
        pending = null
      })
      return pending
    },
    invalidate(token: string): void {
      rejected = token
      if (current?.token === token) current = null
    },
  })
}
