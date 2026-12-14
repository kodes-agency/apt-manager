// Beds24 API V2 basics shared by the token cache and the booking source (docs/research/beds24-api.md): base URL,
// header names, and the mapping of HTTP failures onto the port's SourceError kinds. Error details are fixed phrases;
// Beds24's own text never leaves this folder.
import type { SourceError } from '#/modules/stays'
import type { HttpFailure } from '#/platform/http'

export const BEDS24_API_BASE = 'https://beds24.com/api/v2'
export const BEDS24_SERVICE = 'beds24'
export const WRITES_DISABLED_DETAIL =
  'Beds24 writes are off in this environment'
export const TOKEN_HEADER = 'token'
export const REFRESH_TOKEN_HEADER = 'refreshToken'

const HTTP_UNAUTHORIZED = 401
const HTTP_FORBIDDEN = 403
const HTTP_TOO_MANY_REQUESTS = 429
const HTTP_SERVER_ERROR = 500

/** Test seams shared by everything that calls Beds24. */
export interface Beds24HttpDeps {
  readonly fetchImpl?: typeof fetch
  readonly sleep?: (ms: number) => Promise<void>
}

/** Per-call limits passed to requestJson. Left out: its defaults (10 s per try, GETs tried 3 times). */
export interface Beds24CallBudget {
  readonly timeoutMs?: number
  /** Extra tries of a GET after the first (a POST is never retried). */
  readonly retries?: number
}

export function apiUrl(
  path: string,
  query: ReadonlyArray<readonly [string, string]> = [],
): URL {
  const url = new URL(`${BEDS24_API_BASE}${path}`)
  query.forEach(([name, value]) => url.searchParams.append(name, value))
  return url
}

export const sourceError = (
  kind: SourceError['kind'],
  detail: string,
): SourceError => Object.freeze({ kind, detail })

export function isUnauthorizedStatus(failure: HttpFailure): boolean {
  return failure.kind === 'status' && failure.status === HTTP_UNAUTHORIZED
}

/** The port's error for a failed HTTP call to a data endpoint. */
export function sourceErrorOf(failure: HttpFailure): SourceError {
  switch (failure.kind) {
    case 'timeout':
    case 'network':
      return sourceError('network', 'Beds24 could not be reached')
    case 'bad_body':
      return sourceError('invalid_response', 'Beds24 answered without JSON')
    case 'status':
      return statusError(failure.status)
  }
}

function statusError(status: number): SourceError {
  if (status === HTTP_UNAUTHORIZED || status === HTTP_FORBIDDEN) {
    return sourceError('unauthorized', 'Beds24 refused the access token')
  }
  if (status === HTTP_TOO_MANY_REQUESTS) {
    return sourceError('rate_limited', 'Beds24 credit limit reached')
  }
  if (status >= HTTP_SERVER_ERROR) {
    return sourceError('unknown', 'Beds24 answered with a server error')
  }
  return sourceError('rejected', 'Beds24 refused the request')
}
