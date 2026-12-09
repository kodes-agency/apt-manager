// A `fetch` that answers from exchanges instead of the network, for the contract suites. Routes say which requests get
// which replies, in order (the last reply repeats). Every request is checked against the exchange that answers it:
// the method and path, the query parameter names and the shape of the JSON body must be what the recording shows the
// vendor accepted. A request no route answers, or one that differs from its recording, is kept in `problems()` (and
// the call itself fails), so a contract test that forgets to check still cannot pass over a changed request.
import { pathMatches, shapeMatches } from './exchange'
import type { Exchange } from './exchange'

export type Reply = Exchange | 'network_error' | 'timeout'

export interface Route {
  readonly method: 'GET' | 'POST'
  readonly path: string | RegExp
  /** Which of the requests with this method and path the route answers (default: all of them). */
  readonly when?: (url: URL, body: unknown) => boolean
  readonly replies: readonly Reply[]
  /** False for a reply that stands in for any call (an error reply recorded on another path). Default true. */
  readonly verify?: boolean
}

export interface SeenRequest {
  readonly method: string
  readonly url: URL
  /** The JSON body that was sent, or undefined. */
  readonly body: unknown
}

export interface Replay {
  readonly fetchImpl: typeof fetch
  readonly requests: () => readonly SeenRequest[]
  /** Requests that no route answered or that differ from their recording; empty in a good run. */
  readonly problems: () => readonly string[]
}

const isExchange = (reply: Reply): reply is Exchange =>
  typeof reply !== 'string'

function parsedBody(init: RequestInit | undefined): unknown {
  const text = typeof init?.body === 'string' ? init.body : undefined
  if (text === undefined || text === '') return undefined
  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}

function sameQueryNames(url: URL, recorded: Exchange['request']['query']) {
  if (recorded === undefined) return true
  const names = (list: Iterable<string>) => [...new Set(list)].sort().join(',')
  return names(url.searchParams.keys()) === names(Object.keys(recorded))
}

function differences(url: URL, body: unknown, exchange: Exchange): string[] {
  const { request } = exchange
  const found: string[] = []
  if (!pathMatches(url.pathname, request.path)) {
    found.push(`path ${url.pathname} is not ${request.path}`)
  }
  if (!sameQueryNames(url, request.query)) {
    found.push(`query names ${[...url.searchParams.keys()].join(',')} differ`)
  }
  if (request.body !== undefined && !shapeMatches(body, request.body)) {
    found.push(`body shape differs from the recording of ${request.path}`)
  }
  return found
}

function responseOf(exchange: Exchange): Response {
  const { status, headers, body } = exchange.response
  return new Response(body === null ? '' : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })
}

function matches(route: Route, method: string, url: URL, body: unknown) {
  if (route.method !== method) return false
  const pathOk =
    typeof route.path === 'string'
      ? url.pathname === route.path
      : route.path.test(url.pathname)
  return pathOk && (route.when?.(url, body) ?? true)
}

export function createReplay(routes: readonly Route[]): Replay {
  const used = routes.map(() => 0)
  const seen: SeenRequest[] = []
  const problems: string[] = []

  const fetchImpl: typeof fetch = (input, init) => {
    const url = new URL(String(input))
    const method = (init?.method ?? 'GET').toUpperCase()
    const body = parsedBody(init)
    seen.push({ method, url, body })
    const index = routes.findIndex((r) => matches(r, method, url, body))
    const route = routes.at(index)
    if (index === -1 || route === undefined) {
      problems.push(`no route for ${method} ${url.pathname}`)
      return Promise.reject(
        new Error(`replay: no route for ${method} ${url.pathname}`),
      )
    }
    const at = Math.min(used.at(index) ?? 0, route.replies.length - 1)
    used[index] = (used.at(index) ?? 0) + 1
    const reply = route.replies.at(at)
    if (reply === undefined) {
      return Promise.reject(new Error('replay: a route has no reply'))
    }
    if (reply === 'network_error') {
      return Promise.reject(new TypeError('fetch failed'))
    }
    if (reply === 'timeout') {
      return Promise.reject(new DOMException('timed out', 'TimeoutError'))
    }
    if (isExchange(reply) && route.verify !== false) {
      for (const difference of differences(url, body, reply)) {
        problems.push(difference)
      }
    }
    return Promise.resolve(responseOf(reply))
  }
  return {
    fetchImpl,
    requests: () => seen,
    problems: () => problems,
  }
}
