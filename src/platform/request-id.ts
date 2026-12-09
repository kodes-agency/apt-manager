// The id of one request, for the logs and for the owner: it goes on every log line written while the request is
// handled (src/platform/log.ts) and back to the browser in the `x-request-id` response header, so a report can be
// matched to its lines. Railway's edge sends its own `x-request-id`; it is taken when it is a short, plain token, so
// the same id is found in Railway's request log. Anything else (long, or with characters that could forge a log
// field) is replaced by a fresh id.
export const REQUEST_ID_HEADER = 'x-request-id'

const SAFE_REQUEST_ID = /^[A-Za-z0-9._:-]{8,64}$/

/** The incoming id when it is a short, safe token; otherwise a new random one. */
export function requestIdOf(incoming: string | null): string {
  return incoming !== null && SAFE_REQUEST_ID.test(incoming)
    ? incoming
    : crypto.randomUUID()
}
