// One authenticated call to a Beds24 data endpoint: the access token in the `token` header (never the URL), a 401
// refreshes the token once and sends once more, and the credit headers are reported. GETs retry through requestJson;
// a POST is sent once (requestJson does not retry non-idempotent requests).
import type { SourceError } from '#/modules/stays'
import { requestJson } from '#/platform/http'
import type { HttpFailure, HttpReply } from '#/platform/http'
import { logError, logInfo } from '#/platform/log'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import {
  BEDS24_SERVICE,
  TOKEN_HEADER,
  isUnauthorizedStatus,
  sourceErrorOf,
} from './api'
import type { Beds24CallBudget, Beds24HttpDeps } from './api'
import { creditsOf } from './credits'
import type { Beds24Credits } from './credits'
import type { TokenCache } from './token-cache'

export type { Beds24CallBudget } from './api'

/** May be async (e.g. a database write). Whatever it does, a failure never reaches the caller of the port. */
export type CreditsListener = (credits: Beds24Credits) => void | Promise<void>

/**
 * For calls made while the stay's link lock is held (review B3): one try of at most 5 s, so a Beds24 outage holds
 * the lock (and the webhook or owner waiting for it) seconds, not minutes. The next run tries again. The source's
 * token fetch obeys it too (review D2).
 */
export const SHORT_CALL_BUDGET: Beds24CallBudget = Object.freeze({
  timeoutMs: 5_000,
  retries: 0,
})

export interface Beds24ClientOptions extends Beds24HttpDeps {
  readonly tokens: TokenCache
  readonly onCredits?: CreditsListener
  readonly budget?: Beds24CallBudget
}

export interface Beds24Client {
  readonly send: (
    method: 'GET' | 'POST',
    url: URL,
    body?: unknown,
  ) => Promise<Result<HttpReply, SourceError>>
}

function reportCredits(
  headers: Headers,
  onCredits: CreditsListener | undefined,
): void {
  const credits = creditsOf(headers)
  if (credits === null) return
  logInfo('beds24_credits', {
    remaining: credits.remaining ?? -1,
    resetsInSeconds: credits.resetsInSeconds ?? -1,
    requestCost: credits.requestCost ?? -1,
  })
  if (onCredits === undefined) return
  // A failing listener (a database write, say) must not turn a good Beds24 reply into an error, and a rejected
  // promise must not become an unhandled rejection.
  try {
    void Promise.resolve(onCredits(credits)).catch((error: unknown) => {
      logError('beds24_credits_report_failed', error)
    })
  } catch (error) {
    logError('beds24_credits_report_failed', error)
  }
}

interface Attempt {
  readonly method: 'GET' | 'POST'
  readonly url: URL
  readonly token: string
  readonly body: unknown
}

function sendOnce(
  deps: Beds24HttpDeps & { readonly budget?: Beds24CallBudget },
  a: Attempt,
): Promise<Result<HttpReply, HttpFailure>> {
  const isPost = a.method === 'POST'
  return requestJson(
    a.url,
    {
      method: a.method,
      headers: {
        [TOKEN_HEADER]: a.token,
        accept: 'application/json',
        ...(isPost ? { 'content-type': 'application/json' } : {}),
      },
      ...(isPost ? { body: JSON.stringify(a.body) } : {}),
    },
    {
      service: BEDS24_SERVICE,
      fetchImpl: deps.fetchImpl,
      sleep: deps.sleep,
      ...deps.budget,
    },
  )
}

export function createBeds24Client(options: Beds24ClientOptions): Beds24Client {
  const attempt = (
    method: 'GET' | 'POST',
    url: URL,
    token: string,
    body: unknown,
  ): Promise<Result<HttpReply, HttpFailure>> =>
    sendOnce(options, { method, url, token, body })

  async function sendWithFreshToken(
    method: 'GET' | 'POST',
    url: URL,
    body: unknown,
  ): Promise<Result<HttpReply, HttpFailure | SourceError>> {
    const first = await options.tokens.get()
    if (!first.ok) return first
    const reply = await attempt(method, url, first.value, body)
    if (reply.ok || !isUnauthorizedStatus(reply.error)) return reply
    options.tokens.invalidate(first.value)
    const second = await options.tokens.get()
    if (!second.ok) return second
    return attempt(method, url, second.value, body)
  }

  return Object.freeze({
    async send(method: 'GET' | 'POST', url: URL, body?: unknown) {
      const reply = await sendWithFreshToken(method, url, body)
      if (!reply.ok) {
        const error = reply.error
        return err('detail' in error ? error : sourceErrorOf(error))
      }
      reportCredits(reply.value.headers, options.onCredits)
      return ok(reply.value)
    },
  })
}
