// The id of one request, for the logs and for the owner: it goes on every log line written while the request is
// handled (src/platform/log.ts) and back to the browser in the `x-request-id` response header, so a report can be
// matched to its lines. The app always makes its own id: an incoming `x-request-id` can come from anyone (it is not
// known that Railway's edge sets or replaces it), so taking it as ours would let a caller label its requests with
// another request's id. When the incoming id is a short, plain token it is logged beside ours as `clientRequestId`,
// so a request can still be found by it; anything else (long, or with characters that could forge a log field) is
// dropped.
export const REQUEST_ID_HEADER = 'x-request-id'

const SAFE_REQUEST_ID = /^[A-Za-z0-9._:-]{8,64}$/

export interface RequestIds {
  readonly requestId: string
  readonly clientRequestId?: string
}

/** A new random id for this request, plus the incoming one when it is a short, safe token. */
export function requestIdsOf(incoming: string | null): RequestIds {
  const requestId = crypto.randomUUID()
  return incoming !== null && SAFE_REQUEST_ID.test(incoming)
    ? { requestId, clientRequestId: incoming }
    : { requestId }
}
