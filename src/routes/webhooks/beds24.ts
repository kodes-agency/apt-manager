import { createFileRoute } from '@tanstack/react-router'
import { recordBeds24Webhook } from '#/flows/record-beds24-webhook'
import { getDb } from '#/platform/db/client'
import { beds24WebhookEvents } from '#/platform/db/schema'
import { getEnv } from '#/platform/env'
import { logError } from '#/platform/log'

export const Route = createFileRoute('/webhooks/beds24')({
  server: {
    handlers: {
      POST: ({ request }) =>
        recordBeds24Webhook(request, {
          secret: getEnv().BEDS24_WEBHOOK_SECRET,
          save: async (summary) => {
            await getDb()
              .insert(beds24WebhookEvents)
              .values({ ...summary, fieldNames: [...summary.fieldNames] })
          },
          onError: (error) => logError('beds24_webhook_save_failed', error),
        }),
    },
  },
})
