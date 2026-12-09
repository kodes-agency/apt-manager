// The Beds24 booking webhook, phase 1 (architecture 7.1 step 1): the port checks the secret and parses the body, then
// apply-booking records it. The result says what happened, not how to answer it: the route maps it to HTTP (401, 400,
// 200, and 500 so that Beds24 retries, decision 65), so the flow can also run from a queue or a retry worker.
// `accepted` covers a message applied, already recorded, stale or ignored; `retry_later` an apply (or the settings
// read before it) that failed or lost a race.
import type { BookingSnapshot, BookingSource } from '#/modules/stays'
import { logError, logInfo } from '#/platform/log'
import { applyBooking } from './apply-booking'
import type {
  ApplyBookingDeps,
  ApplyBookingOutcome,
  ApplyBookingSettings,
} from './apply-booking'

export interface HandleWebhookDeps extends Omit<ApplyBookingDeps, 'settings'> {
  readonly source: Pick<BookingSource, 'parseWebhook'>
  /**
   * The apply settings, or a loader the route passes so they are read per request, and only once the secret and
   * the body were accepted (an unauthenticated caller causes no database read).
   */
  readonly settings:
    ApplyBookingSettings | (() => Promise<ApplyBookingSettings>)
  /**
   * Called with the outcome (and the snapshot) of a message that was applied, recorded, stale or ignored, e.g. to
   * raise the "unassigned" or "unknown room" alert. A failure here is logged; the result stays `accepted` because the
   * apply is already recorded.
   */
  readonly onApplied?: (
    outcome: ApplyBookingOutcome,
    snapshot: BookingSnapshot,
  ) => void | Promise<void>
}

export type Beds24WebhookResult = {
  readonly kind: 'unauthorized' | 'invalid_body' | 'accepted' | 'retry_later'
}

const UNAUTHORIZED: Beds24WebhookResult = Object.freeze({
  kind: 'unauthorized',
})
const INVALID_BODY: Beds24WebhookResult = Object.freeze({
  kind: 'invalid_body',
})
const ACCEPTED: Beds24WebhookResult = Object.freeze({ kind: 'accepted' })
const RETRY_LATER: Beds24WebhookResult = Object.freeze({ kind: 'retry_later' })

async function settingsOf(
  deps: HandleWebhookDeps,
): Promise<ApplyBookingSettings> {
  return typeof deps.settings === 'function' ? deps.settings() : deps.settings
}

async function afterApply(
  deps: HandleWebhookDeps,
  outcome: ApplyBookingOutcome,
  snapshot: BookingSnapshot,
): Promise<void> {
  try {
    await deps.onApplied?.(outcome, snapshot)
  } catch (error) {
    logError('beds24_webhook_after_apply_failed', error, {
      bookingId: snapshot.bookingId,
    })
  }
}

export async function handleBeds24Webhook(
  request: Request,
  deps: HandleWebhookDeps,
): Promise<Beds24WebhookResult> {
  const parsed = await deps.source.parseWebhook(request)
  if (!parsed.ok) {
    logInfo('beds24_webhook_refused', { kind: parsed.error.kind })
    return parsed.error.kind === 'unauthorized' ? UNAUTHORIZED : INVALID_BODY
  }
  const snapshot = parsed.value
  let outcome: ApplyBookingOutcome
  try {
    const settings = await settingsOf(deps)
    outcome = await applyBooking(snapshot, 'webhook', { ...deps, settings })
  } catch (error) {
    // Nothing was recorded (one transaction), so the retry or the next pull applies the message.
    logError('beds24_webhook_failed', error, { bookingId: snapshot.bookingId })
    return RETRY_LATER
  }
  if (outcome.kind === 'conflict') return RETRY_LATER
  await afterApply(deps, outcome, snapshot)
  return ACCEPTED
}
