// Phase 0 (P0.2): a summary of each authenticated Beds24 booking webhook, without personal values (field names and
// ids), saved to `beds24_webhook_event` until P0.2 on the real account has confirmed the body shape: it is the only
// record of a body the phase-1 parser refuses. Remove this file, its table and the overview counter after P0.2.
//
// The request is copied only once the secret is accepted, so an unauthenticated body is never copied or read, and the
// copy is read with the same size cap as the parser's (a body that never ends is abandoned at the cap).
import { logError, logInfo } from '#/platform/log'
import { readWebhookJson } from './parse-webhook'
import {
  WEBHOOK_SECRET_HEADER,
  isAuthorized,
  summarizeBookingWebhook,
} from './webhook'
import type { WebhookSummary } from './webhook'

export interface Beds24WebhookRecorderConfig {
  readonly secret: string
  readonly save: (summary: WebhookSummary) => Promise<void>
}

export interface Beds24WebhookRecorder {
  /** A copy of the request to record after the webhook is handled, or null when the secret is missing or wrong. */
  readonly copyIfAuthorized: (request: Request) => Request | null
  /** Reads the copy (capped) and saves its summary. Never throws: a failure is logged and the answer is unchanged. */
  readonly record: (copy: Request) => Promise<void>
}

export function createBeds24WebhookRecorder(
  config: Beds24WebhookRecorderConfig,
): Beds24WebhookRecorder {
  return {
    copyIfAuthorized: (request) =>
      isAuthorized(request.headers.get(WEBHOOK_SECRET_HEADER), config.secret)
        ? request.clone()
        : null,
    record: async (copy) => {
      const body = await readWebhookJson(copy)
      if (!body.ok) {
        logInfo('beds24_webhook_summary_skipped', { reason: body.error.detail })
        return
      }
      try {
        await config.save(summarizeBookingWebhook(body.value))
      } catch (error) {
        logError('beds24_webhook_save_failed', error)
      }
    },
  }
}
