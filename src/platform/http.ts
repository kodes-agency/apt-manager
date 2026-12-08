// fetch with a timeout, bounded retries and redacted logging, for the adapters in src/integrations. Logs carry the
// service name, method, host, path, status, attempt and duration only: never query strings (tokens can sit there),
// headers or bodies. Callers parse and validate the body themselves (it is untrusted until a Zod schema says otherwise).
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { logInfo } from './log'

export type HttpFailure =
  | { readonly kind: 'timeout' }
  | { readonly kind: 'network' }
  | {
      readonly kind: 'status'
      readonly status: number
      readonly retryAfterSeconds: number | null
    }
  | { readonly kind: 'bad_body'; readonly status: number }

export interface HttpReply {
  readonly status: number
  readonly headers: Headers
  /** The parsed JSON body; `null` for an empty body. Untrusted: validate before use. */
  readonly body: unknown
}

export interface HttpOptions {
  /** Short name for logs, e.g. 'beds24'. */
  readonly service: string
  /**
   * What to log instead of the URL path, for APIs that put a secret in the path (Telegram: `/bot<token>/…`).
   * Defaults to the path itself.
   */
  readonly logPath?: string
  readonly timeoutMs?: number
  /** Extra attempts after the first. Only used for idempotent requests (see `idempotent`). */
  readonly retries?: number
  /** Allow retries for a non-GET request the caller knows is safe to repeat. GET and HEAD always are. */
  readonly idempotent?: boolean
  readonly fetchImpl?: typeof fetch
  readonly sleep?: (ms: number) => Promise<void>
  readonly now?: () => number
}

export const DEFAULT_TIMEOUT_MS = 10_000
export const DEFAULT_RETRIES = 2
const BACKOFF_MS = [500, 2_000, 5_000] as const
const MAX_RETRY_AFTER_SECONDS = 30
const HTTP_TOO_MANY_REQUESTS = 429
const HTTP_SERVER_ERROR = 500

const realSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms))

/** Seconds from a Retry-After header given in seconds; null for a date, a missing or a bad value. */
export function retryAfterSecondsOf(value: string | null): number | null {
  if (value === null || !/^[0-9]{1,6}$/.test(value.trim())) return null
  return Number(value.trim())
}

function isRetryable(failure: HttpFailure): boolean {
  if (failure.kind === 'timeout' || failure.kind === 'network') return true
  if (failure.kind !== 'status') return false
  return (
    failure.status === HTTP_TOO_MANY_REQUESTS ||
    failure.status >= HTTP_SERVER_ERROR
  )
}

function delayBefore(attempt: number, failure: HttpFailure): number {
  const backoff = BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)]
  if (failure.kind !== 'status' || failure.retryAfterSeconds === null) {
    return backoff
  }
  const capped = Math.min(failure.retryAfterSeconds, MAX_RETRY_AFTER_SECONDS)
  return Math.max(backoff, capped * 1_000)
}

function transportFailure(error: unknown): HttpFailure {
  const isTimeout =
    error instanceof DOMException && error.name === 'TimeoutError'
  return { kind: isTimeout ? 'timeout' : 'network' }
}

async function parseBody(
  response: Response,
): Promise<Result<unknown, HttpFailure>> {
  let text: string
  try {
    // The timeout signal also covers the body: a stalled or cut-off body ends here, not as a thrown error.
    text = await response.text()
  } catch (error) {
    return err(transportFailure(error))
  }
  if (text.trim() === '') return ok(null)
  try {
    return ok(JSON.parse(text) as unknown)
  } catch {
    // The body is not JSON; its text is never logged or returned, it may echo secrets.
    return err({ kind: 'bad_body', status: response.status })
  }
}

async function attemptOnce(
  url: URL,
  init: RequestInit,
  options: HttpOptions,
): Promise<Result<HttpReply, HttpFailure>> {
  const fetchImpl = options.fetchImpl ?? fetch
  const signal = AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS)
  let response: Response
  try {
    response = await fetchImpl(url, { ...init, signal })
  } catch (error) {
    return err(transportFailure(error))
  }
  if (!response.ok) {
    // Drop the body so the connection can be reused; its content is not kept. A failed cancel changes nothing.
    await response.body?.cancel().catch(() => undefined)
    return err({
      kind: 'status',
      status: response.status,
      retryAfterSeconds: retryAfterSecondsOf(
        response.headers.get('retry-after'),
      ),
    })
  }
  const body = await parseBody(response)
  if (!body.ok) return body
  return ok({
    status: response.status,
    headers: response.headers,
    body: body.value,
  })
}

function outcomeOf(result: Result<HttpReply, HttpFailure>): string {
  if (result.ok) return String(result.value.status)
  return result.error.kind === 'status'
    ? String(result.error.status)
    : result.error.kind
}

/**
 * One HTTP request with JSON reply. Retries timeouts, network errors, 429 and 5xx for idempotent requests, waiting
 * 0.5 s, 2 s, then 5 s (or the server's Retry-After, capped at 30 s). Non-2xx replies come back as a `status`
 * failure; the reply body of a failure is discarded.
 */
export async function requestJson(
  url: URL,
  init: RequestInit,
  options: HttpOptions,
): Promise<Result<HttpReply, HttpFailure>> {
  const method = (init.method ?? 'GET').toUpperCase()
  const canRetry =
    method === 'GET' || method === 'HEAD' || options.idempotent === true
  const retries = canRetry ? (options.retries ?? DEFAULT_RETRIES) : 0
  const now = options.now ?? Date.now
  const sleep = options.sleep ?? realSleep

  for (let attempt = 0; ; attempt += 1) {
    const startedAt = now()
    const result = await attemptOnce(url, init, options)
    logInfo('http_request', {
      service: options.service,
      method,
      host: url.host,
      path: options.logPath ?? url.pathname,
      outcome: outcomeOf(result),
      attempt: attempt + 1,
      ms: now() - startedAt,
    })
    if (result.ok || attempt >= retries || !isRetryable(result.error)) {
      return result
    }
    await sleep(delayBefore(attempt, result.error))
  }
}
