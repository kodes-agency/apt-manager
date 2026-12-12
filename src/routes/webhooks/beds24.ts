// POST /webhooks/beds24 (architecture 7.1 step 1). CSRF does not apply here (shouldCheckCsrf exempts /webhooks/):
// the secret header is the proof. The handler and its services are server-only (TanStack Start strips `server`
// handlers from the browser bundle). The flow says what happened; this route alone turns that into HTTP. Answers
// carry no details; a 500 makes Beds24 retry (decision 65).
import { createFileRoute } from '@tanstack/react-router'
import { startAfterResponse } from '#/flows/scheduled/run-now'
import { getServices } from '#/container'
import { receiveBeds24Webhook } from '#/flows/receive-beds24-webhook'
import type { Beds24WebhookResult } from '#/flows/receive-beds24-webhook'

const ANSWERS: Readonly<
  Record<Beds24WebhookResult['kind'], { status: number; body: string }>
> = {
  unauthorized: { status: 401, body: 'unauthorized' },
  invalid_body: { status: 400, body: 'invalid' },
  accepted: { status: 200, body: 'ok' },
  retry_later: { status: 500, body: 'error' },
}

function answer(result: Beds24WebhookResult): Response {
  const { status, body } = ANSWERS[result.kind]
  return new Response(body, {
    status,
    headers: { 'content-type': 'text/plain' },
  })
}

export const Route = createFileRoute('/webhooks/beds24')({
  server: {
    handlers: {
      POST: async ({ request }) =>
        answer(
          await receiveBeds24Webhook(
            request,
            getServices(),
            startAfterResponse,
          ),
        ),
    },
  },
})
