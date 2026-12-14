// The Beds24 booking webhook, phase 1 (architecture 7.1 step 1): the port checks the secret and parses the body. The
// webhook is a signal, not the data: only the booking id is taken from the body, the booking is read back from Beds24
// (the reader, the short-budget source) and apply-booking records what Beds24 returns. So a body that holds the
// secret but not the truth can neither change a stay nor outrank the later pulls, and the event log and its
// idempotency key hold only Beds24's own (booking, modifiedTime). A failed read back applies and records nothing and
// asks Beds24 to retry; the 15-minute pull lists every changed booking anyway. A booking Beds24 returns that does not
// map is not retried: it is accepted with nothing applied (decision 165). Without the Beds24 API (no reader)
// nothing can be read back, so nothing is applied. The result says what happened, not how to answer it: the route maps
// it to HTTP (401, 400, 200, and 500 so that Beds24 retries, decision 65), so the flow can also run from a queue or a
// retry worker. `accepted` covers a message applied, already recorded, stale, ignored, or not applied (the booking is
// gone or does not map, or there is no reader); `retry_later` a read back, an apply (or the settings read before it) that failed or
// lost a race.
import type { AppServices } from './services'
import type { BookingSnapshot } from '#/modules/stays'
import { logError, logInfo } from '#/platform/log'
import { applyBooking } from './apply-booking'
import type {
  ApplyBookingDeps,
  ApplyBookingOutcome,
  ApplyBookingSettings,
} from './apply-booking'

export interface HandleWebhookDeps extends Omit<ApplyBookingDeps, 'settings'> {
  readonly source: AppServices['webhookParser']
  /**
   * The apply settings, or a loader the route passes so they are read per request, and only once the secret and
   * the body were accepted (an unauthenticated caller causes no database read).
   */
  readonly settings:
    ApplyBookingSettings | (() => Promise<ApplyBookingSettings>)
  /**
   * Called with the outcome (and the snapshot read back from Beds24) of a message that was applied, recorded, stale
   * or ignored, e.g. to raise the "unassigned" or "unknown room" alert. A failure here is logged; the result stays `accepted` because the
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

/** The booking as Beds24 has it now, or why there is none to apply. */
type ReadBack =
  | { readonly kind: 'read'; readonly snapshot: BookingSnapshot }
  | { readonly kind: 'gone' | 'no_reader' | 'unmappable' | 'failed' }

async function readBack(
  deps: HandleWebhookDeps,
  bookingId: number,
): Promise<ReadBack> {
  if (deps.reader == null) return { kind: 'no_reader' }
  const read = await deps.reader.getBooking(bookingId)
  // Beds24 answered, but the booking does not map (decision 165). A retry reads the same booking, so it cannot help
  // until the booking changes in Beds24, and that change sends a webhook of its own; the 15-minute pull already
  // reports it as unreadable. Only a failed read (network, timeout, 5xx) is worth a retry.
  if (!read.ok && read.error.kind === 'invalid_response') {
    return { kind: 'unmappable' }
  }
  if (!read.ok) {
    logInfo('beds24_webhook_reread_failed', {
      bookingId,
      kind: read.error.kind,
    })
    return { kind: 'failed' }
  }
  return read.value === null
    ? { kind: 'gone' }
    : { kind: 'read', snapshot: read.value }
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
  // Only the id is taken from the body; everything applied comes from Beds24.
  const { bookingId } = parsed.value
  let snapshot: BookingSnapshot
  let outcome: ApplyBookingOutcome
  try {
    const current = await readBack(deps, bookingId)
    if (current.kind === 'failed') return RETRY_LATER
    if (current.kind !== 'read') {
      logInfo('beds24_webhook_not_applied', { bookingId, reason: current.kind })
      return ACCEPTED
    }
    snapshot = current.snapshot
    const settings = await settingsOf(deps)
    outcome = await applyBooking(snapshot, 'webhook', { ...deps, settings })
  } catch (error) {
    // Nothing was recorded (one transaction), so the retry or the next pull applies the booking.
    logError('beds24_webhook_failed', error, { bookingId })
    return RETRY_LATER
  }
  if (outcome.kind === 'conflict') return RETRY_LATER
  await afterApply(deps, outcome, snapshot)
  return ACCEPTED
}
