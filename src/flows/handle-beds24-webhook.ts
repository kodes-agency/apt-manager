// The Beds24 booking webhook, phase 1 (architecture 7.1 step 1): the port checks the secret and parses the body, then
// apply-booking records it. Answers carry no details: 401 for a wrong secret, 400 for a body that is not a booking,
// 200 once the message is applied, already recorded, stale or ignored, and 500 when the apply (or the settings read
// before it) failed so Beds24 retries (decision 65).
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
   * raise the "unassigned" or "unknown room" alert. A failure here is logged; the answer stays 200 because the apply
   * is already recorded.
   */
  readonly onApplied?: (
    outcome: ApplyBookingOutcome,
    snapshot: BookingSnapshot,
  ) => void | Promise<void>
}

const answer = (status: number, body: string): Response =>
  new Response(body, { status, headers: { 'content-type': 'text/plain' } })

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
): Promise<Response> {
  const parsed = await deps.source.parseWebhook(request)
  if (!parsed.ok) {
    logInfo('beds24_webhook_refused', { kind: parsed.error.kind })
    return parsed.error.kind === 'unauthorized'
      ? answer(401, 'unauthorized')
      : answer(400, 'invalid')
  }
  const snapshot = parsed.value
  let outcome: ApplyBookingOutcome
  try {
    const settings = await settingsOf(deps)
    outcome = await applyBooking(snapshot, 'webhook', { ...deps, settings })
  } catch (error) {
    // Nothing was recorded (one transaction), so the retry or the next pull applies the message.
    logError('beds24_webhook_failed', error, { bookingId: snapshot.bookingId })
    return answer(500, 'error')
  }
  if (outcome.kind === 'conflict') return answer(500, 'error')
  await afterApply(deps, outcome, snapshot)
  return answer(200, 'ok')
}
