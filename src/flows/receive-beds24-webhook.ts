// What POST /webhooks/beds24 runs (architecture 7.1 step 1): handleBeds24Webhook with the apply settings read per
// request (only after the secret and body were accepted), then the owner alerts of the outcome (the unassigned stay;
// a changed near stay whose way in was shown is raised inside the apply; ignored bookings are derived on the
// alert-check run). Alerts are database writes only; delivery happens on the next
// 5-minute run.
//
// The phase-0 summary (`beds24_webhook_events`, field names and ids, no personal values) is still recorded for every
// authenticated call through `recordSummary`, until P0.2 on the real account has confirmed the body shape: it is the
// only record of a body the phase-1 parser refuses. Remove it (and the table and the overview counter) after P0.2.
import { raiseBeds24OwnerAlerts } from './beds24-owner-alerts'
import { readSyncSettings } from './flow-settings'
import type { SyncSettings } from './flow-settings'
import { handleBeds24Webhook } from './handle-beds24-webhook'
import { ownerFactsOf } from './pull-bookings'
import { raiseDepsOf } from './scheduled/job-steps'
import type { AppServices } from './services'
import { logError } from '#/platform/log'

export interface ReceiveWebhookOptions {
  /** Phase 0 recorder; called with a copy of the request unless the secret was refused. Must not throw. */
  readonly recordSummary?: (request: Request) => Promise<void>
}

const UNAUTHORIZED = 401

async function recordCopy(
  copy: Request | null,
  status: number,
  options: ReceiveWebhookOptions,
): Promise<void> {
  if (copy === null || options.recordSummary === undefined) return
  if (status === UNAUTHORIZED) return
  try {
    await options.recordSummary(copy)
  } catch (error) {
    logError('beds24_webhook_summary_failed', error)
  }
}

export async function receiveBeds24Webhook(
  request: Request,
  services: AppServices,
  options: ReceiveWebhookOptions = {},
): Promise<Response> {
  const copy = options.recordSummary === undefined ? null : request.clone()
  let loaded: Promise<SyncSettings> | null = null
  const settings = () =>
    (loaded ??= readSyncSettings(
      services.db,
      services.guestOrigin,
      services.adminOrigin,
    ))
  // The tie read uses the short call budget (review D7): one try of at most 5 s, so the webhook answers before Beds24
  // gives up on it and retries (another tie, another read). The read holds no lock or transaction.
  const sources = services.linkWriter ?? services.bookingSource
  const response = await handleBeds24Webhook(request, {
    db: services.db,
    cipher: services.cipher,
    now: services.now,
    lockWaitMs: services.lockWaitMs,
    source: services.webhookParser,
    settings: async () => (await settings()).apply,
    // A same-second tie is resolved by reading the booking (review B2); without the API it answers 500.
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
      const facts = ownerFactsOf(snapshot, outcome)
      if (facts.length === 0) return
      const { linkFailureUrgentHours } = await settings()
      await raiseBeds24OwnerAlerts(
        facts,
        raiseDepsOf(services, linkFailureUrgentHours),
      )
    },
  })
  await recordCopy(copy, response.status, options)
  return response
}
