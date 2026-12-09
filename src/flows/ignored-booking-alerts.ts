// The "booking ignored" owner alerts (spec 7.1 "Other room or property: ignore and alert"; review wave 4, B4, decision
// 120), derived on every alert-check run from the recorded Beds24 events rather than from one apply's outcome: an
// alert survives a failed pull, a lost webhook answer and every later `already_recorded` delivery, and resolves by
// absence once the booking is applied normally (or its events age out of the 30-day window).
// One alert per booking: this replaces the old one-shot `unknown_room` alert of the webhook and pull. The events keep
// no room id, so the alert's room is null (the owner opens the booking by its id).
import type { BookingIgnoredReason } from '#/modules/alerts'
import { listIgnoredBookings } from '#/modules/stays/index.server'
import type { AlertedIgnoreReason } from '#/modules/stays/index.server'
import { raiseAlertsFrom } from './raise-alerts'
import type {
  BookingIgnoredFact,
  RaiseAlertsDeps,
  RaiseAlertsResult,
} from './raise-alerts'

/** Events received in this many days are read (beds24_event is purged after 30 days anyway). */
export const IGNORED_BOOKING_LOOKBACK_DAYS = 30
const MS_PER_DAY = 86_400_000

const ALERT_REASON: Readonly<
  Record<AlertedIgnoreReason, BookingIgnoredReason>
> = {
  unknown_room: 'unknown_room',
  other_property: 'other_property',
  black: 'owner_block',
  future_time: 'future_time',
}

/** The facts for `raiseAlertsFrom('beds24_ignored', …)`: every booking the sync ignores now and the owner must know. */
export async function ignoredBookingFacts(
  deps: Pick<RaiseAlertsDeps, 'db' | 'now'>,
): Promise<readonly BookingIgnoredFact[]> {
  const since = new Date(
    deps.now().getTime() - IGNORED_BOOKING_LOOKBACK_DAYS * MS_PER_DAY,
  )
  const ignored = await listIgnoredBookings(deps.db, since)
  return ignored.map((booking) => ({
    kind: 'booking_ignored',
    bookingId: booking.bookingId,
    roomId: null,
    reason: ALERT_REASON[booking.reason],
  }))
}

/** Raises the open ones and resolves those no longer ignored. */
export async function raiseIgnoredBookingAlerts(
  deps: RaiseAlertsDeps,
): Promise<RaiseAlertsResult> {
  return raiseAlertsFrom(
    'beds24_ignored',
    await ignoredBookingFacts(deps),
    deps,
  )
}
