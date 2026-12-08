// POST /webhooks/beds24 (architecture 7.1 step 1). CSRF does not apply here (shouldCheckCsrf exempts /webhooks/):
// the secret header is the proof. The handler and its services are server-only (TanStack Start strips `server`
// handlers from the browser bundle).
import { createFileRoute } from '@tanstack/react-router'
import { getServices } from '#/container'
import { receiveBeds24Webhook } from '#/flows/receive-beds24-webhook'
import { recordBeds24Webhook } from '#/flows/record-beds24-webhook'
import { getDb } from '#/platform/db/client'
import { beds24WebhookEvents } from '#/platform/db/schema'
import { getEnv } from '#/platform/env'
import { logError } from '#/platform/log'

/** Phase 0 (P0.2): the summary without personal values, kept until P0.2 confirms the body shape. */
async function recordSummary(request: Request): Promise<void> {
  await recordBeds24Webhook(request, {
    secret: getEnv().BEDS24_WEBHOOK_SECRET,
    save: async (summary) => {
      await getDb()
        .insert(beds24WebhookEvents)
        .values({ ...summary, fieldNames: [...summary.fieldNames] })
    },
    onError: (error) => logError('beds24_webhook_save_failed', error),
  })
}

export const Route = createFileRoute('/webhooks/beds24')({
  server: {
    handlers: {
      POST: ({ request }) =>
        receiveBeds24Webhook(request, getServices(), { recordSummary }),
    },
  },
})
