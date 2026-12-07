// Phase 0 (P0.2): record each Beds24 booking webhook as a summary without personal data, to learn what Beds24
// sends and when. The real sync (apply-booking) replaces this in phase 1.
import {
  WEBHOOK_SECRET_HEADER,
  isAuthorized,
  summarizeBookingWebhook,
} from '#/integrations/beds24/webhook'
import type { WebhookSummary } from '#/integrations/beds24/webhook'

export interface RecordWebhookDeps {
  readonly secret: string
  readonly save: (summary: WebhookSummary) => Promise<void>
  readonly onError?: (error: unknown) => void
}

const answer = (status: number, body: string) =>
  new Response(body, { status, headers: { 'content-type': 'text/plain' } })

export async function recordBeds24Webhook(
  request: Request,
  deps: RecordWebhookDeps,
): Promise<Response> {
  if (!isAuthorized(request.headers.get(WEBHOOK_SECRET_HEADER), deps.secret))
    return answer(401, 'unauthorized')
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return answer(400, 'invalid json')
  }
  try {
    await deps.save(summarizeBookingWebhook(body))
    return answer(200, 'ok')
  } catch (error) {
    // A failed save answers 500 so that Beds24 retries (decision 65); no details leave the server.
    deps.onError?.(error)
    return answer(500, 'error')
  }
}
