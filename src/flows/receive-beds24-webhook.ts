// What POST /webhooks/beds24 runs (architecture 7.1 step 1): handleBeds24Webhook, which reads the booking back from
// Beds24 and applies that, with the apply settings read per request (only after the secret and body were accepted),
// then the owner alerts of the outcome (the unassigned stay; a changed near stay whose way in was shown is raised
// inside the apply; ignored bookings are derived on the alert-check run). Alerts are database writes only; delivery
// happens on the next 5-minute run.
//
// The phase-0 summary (`beds24_webhook_events`, field names and ids, no personal values) is still recorded for every
// authenticated call through `services.webhookRecorder`, until P0.2 on the real account has confirmed the body shape:
// it is the only record of a body the phase-1 parser refuses. The recorder copies the request only once the secret is
// accepted, so an unauthenticated body is never copied or read. Remove it (and the table and the overview counter)
// after P0.2.
import { afterBookingChange } from './scheduled/run-now'
import type { StartLater } from './scheduled/run-now'
import { raiseBeds24OwnerAlerts } from './beds24-owner-alerts'
import { readSyncSettings } from './flow-settings'
import type { SyncSettings } from './flow-settings'
import { handleBeds24Webhook } from './handle-beds24-webhook'
import type { Beds24WebhookResult } from './handle-beds24-webhook'
import { ownerFactsOf } from './pull-bookings'
import { raiseDepsOf } from './scheduled/job-steps'
import type { AppServices, WebhookRecorder } from './services'
import { logError } from '#/platform/log'

export type { Beds24WebhookResult }

export async function receiveBeds24Webhook(
  request: Request,
  services: AppServices,
  startLater?: StartLater,
): Promise<Beds24WebhookResult> {
  const recorder = services.webhookRecorder ?? null
  const copy = recorder?.copyIfAuthorized(request) ?? null
  let loaded: Promise<SyncSettings> | null = null
  const settings = () =>
    (loaded ??= readSyncSettings(
      services.db,
      services.guestOrigin,
      services.adminOrigin,
    ))
  // The read back of the booking (the webhook is a signal, see handle-beds24-webhook.ts) and a same-second tie read
  // use the short call budget: one try of at most 5 s, so the webhook answers before Beds24 gives up on it and
  // retries. The reads hold no lock or transaction.
  const sources = services.linkWriter ?? services.bookingSource
  const result = await handleBeds24Webhook(request, {
    db: services.db,
    cipher: services.cipher,
    now: services.now,
    lockWaitMs: services.lockWaitMs,
    source: services.webhookParser,
    settings: async () => (await settings()).apply,
    // Without the API nothing can be read back, so nothing is applied (the webhook still answers 200).
    reader:
      sources === null
        ? null
        : {
            getBooking: async (bookingId) =>
              sources((await settings()).apply.propertyId).getBooking(
                bookingId,
              ),
          },
    onApplied: async (outcome, snapshot) => {
      if (outcome.kind === 'applied' && startLater) {
        startLater(() =>
          afterBookingChange(services, outcome.stayId, startLater),
        )
      }
      const facts = ownerFactsOf(snapshot, outcome)
      if (facts.length === 0) return
      const { linkFailureUrgentHours } = await settings()
      await raiseBeds24OwnerAlerts(
        facts,
        raiseDepsOf(services, linkFailureUrgentHours),
      )
    },
  })
  if (recorder !== null && copy !== null) await recordCopy(recorder, copy)
  return result
}

/** The summary must never change the answer: the webhook is already handled. */
async function recordCopy(
  recorder: WebhookRecorder,
  copy: Request,
): Promise<void> {
  try {
    await recorder.record(copy)
  } catch (error) {
    logError('beds24_webhook_summary_failed', error)
  }
}
