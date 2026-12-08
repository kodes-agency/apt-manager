// The external monitor ping (architecture sections 7.5 and 8): the 5-minute job calls this after each successful run, so
// the monitor alarms when the pings stop. Callers treat a failed ping as a log line, never as a job failure.
//
// A ping URL usually carries a secret in its path or query (the check's id). `requestJson` logs the path, so the
// request is made for a redacted URL and `fetchImpl` is wrapped to swap in the real one just before the network call.
import { requestJson } from '#/platform/http'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'

export interface HealthcheckConfig {
  readonly url: string
  readonly fetchImpl?: typeof fetch
}

export interface HealthcheckError {
  readonly kind: 'invalid_url' | 'network' | 'status'
  /** For logs only; a fixed phrase. */
  readonly detail: string
}

const TIMEOUT_MS = 5_000
const REDACTED_PATH = '/ping'

function parseHttpsUrl(value: string): URL | null {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' ? url : null
  } catch {
    return null
  }
}

/**
 * Sends to the real URL while `requestJson` only sees the redacted one. A monitor answers 2xx with plain text, which
 * `requestJson` would log as `bad_body`: the body of a successful ping is of no use, so it is dropped here.
 */
function pingFetch(realUrl: URL, fetchImpl: typeof fetch): typeof fetch {
  return async (_redacted, init) => {
    const response = await fetchImpl(realUrl, init)
    if (!response.ok) return response
    await response.body?.cancel().catch(() => undefined)
    return new Response(null, { status: response.status })
  }
}

export async function pingHealthcheck(
  config: HealthcheckConfig,
): Promise<Result<void, HealthcheckError>> {
  const realUrl = parseHttpsUrl(config.url)
  if (realUrl === null) {
    return err({ kind: 'invalid_url', detail: 'ping URL is not an https URL' })
  }
  const fetchImpl = config.fetchImpl ?? fetch
  const result = await requestJson(
    new URL(REDACTED_PATH, realUrl.origin),
    { method: 'GET' },
    {
      service: 'healthcheck',
      timeoutMs: TIMEOUT_MS,
      retries: 0,
      fetchImpl: pingFetch(realUrl, fetchImpl),
    },
  )
  if (result.ok) return ok(undefined)
  const { error } = result
  if (error.kind === 'status') {
    return err({ kind: 'status', detail: 'monitor refused the ping' })
  }
  return err({ kind: 'network', detail: 'monitor not reachable' })
}
