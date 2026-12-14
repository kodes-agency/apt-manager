// A `fetch` that passes every call through to the network and keeps what went over the wire, so a `record:<vendor>`
// script can run the REAL adapter (its own request building and parsing) and save the exchanges afterwards. What it
// keeps is raw: tokens are still in it until `redactExchange` has run, so nothing here is written or logged.
import type { Exchange } from '../../test/support/exchange'

export interface Captured {
  readonly method: string
  readonly url: URL
  readonly requestBody: unknown
  readonly status: number
  readonly headers: Readonly<Record<string, string>>
  /** The parsed JSON reply; null for an empty or non-JSON body. */
  readonly body: unknown
}

export interface Recorder {
  readonly fetchImpl: typeof fetch
  readonly captured: () => readonly Captured[]
}

/** Headers worth keeping: the rate and credit headers (their names differ between sources) and Retry-After. */
const KEPT_HEADER =
  /^(retry-after|x-[a-z0-9-]*(credit|limit|cost|reset)[a-z0-9-]*)$/

function jsonOrNull(text: string): unknown {
  if (text.trim() === '') return null
  try {
    return JSON.parse(text) as unknown
  } catch {
    return null
  }
}

function keptHeaders(headers: Headers): Record<string, string> {
  return Object.fromEntries(
    [...headers.entries()].filter(([name]) => KEPT_HEADER.test(name)),
  )
}

export function createRecorder(real: typeof fetch = fetch): Recorder {
  const seen: Captured[] = []
  const fetchImpl: typeof fetch = async (input, init) => {
    const response = await real(input, init)
    const text = await response.clone().text()
    const body = typeof init?.body === 'string' ? init.body : undefined
    seen.push({
      method: (init?.method ?? 'GET').toUpperCase(),
      url: new URL(String(input)),
      requestBody: body === undefined ? undefined : jsonOrNull(body),
      status: response.status,
      headers: keptHeaders(response.headers),
      body: jsonOrNull(text),
    })
    return response
  }
  return { fetchImpl, captured: () => seen }
}

function queryOf(url: URL): Record<string, string[]> | undefined {
  const names = [...new Set(url.searchParams.keys())]
  if (names.length === 0) return undefined
  return Object.fromEntries(names.map((n) => [n, url.searchParams.getAll(n)]))
}

/** The raw exchange; run it through `redactExchange` before it goes anywhere. */
export function toExchange(
  captured: Captured,
  meta: Exchange['meta'],
): Exchange {
  return {
    meta,
    request: {
      method: captured.method,
      path: captured.url.pathname,
      ...(queryOf(captured.url) === undefined
        ? {}
        : { query: queryOf(captured.url) }),
      ...(captured.requestBody === undefined
        ? {}
        : { body: captured.requestBody }),
    },
    response: {
      status: captured.status,
      ...(Object.keys(captured.headers).length === 0
        ? {}
        : { headers: { ...captured.headers } }),
      body: captured.body,
    },
  }
}
