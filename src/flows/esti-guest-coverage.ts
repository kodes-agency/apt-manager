// A missing guest has no registration row. Use the same arrival window and guest count for
// the reminder and the owner's review, keeping the count separate from the CSV totals.
import { estiReminderDueAt, isDue } from '#/modules/alerts'
import { guestCountStatus } from '#/modules/check-in'
import type { GuestRecord } from '#/modules/check-in/index.server'
import { effectiveStayTimes } from '#/modules/stays'
import type { StayRecord, StayTimeSettings } from '#/modules/stays'
import { addDays, sofiaDateOf } from '#/shared/sofia-time'

export const ESTI_REMINDER_LOOKBACK_DAYS = 7

type Guest = Pick<GuestRecord, 'status'>

export function portalCoversStay(
  stay: StayRecord,
  guests: readonly Guest[],
  registrations: readonly unknown[],
): boolean {
  return (
    stay.estiPortalConfirmedAt != null &&
    !guests.length &&
    !registrations.length
  )
}

export function missingEstiGuests(
  stay: StayRecord,
  guests: readonly Guest[],
  registrations: readonly unknown[],
  today: string,
): number {
  if (
    stay.arrivalOn < addDays(today, -ESTI_REMINDER_LOOKBACK_DAYS) ||
    portalCoversStay(stay, guests, registrations)
  )
    return 0
  return guestCountStatus(guests, stay).missing
}

export interface EstiReviewTiming {
  readonly now: Date
  readonly stayTimes: StayTimeSettings
  readonly reminderTime: string
}

/** A confirmation covers only a completed visit with no local guest or registration history. */
export function estiGuestReview(
  stay: StayRecord,
  guests: readonly Guest[],
  registrations: readonly unknown[],
  timing: EstiReviewTiming,
) {
  if (
    stay.status !== 'confirmed' ||
    stay.noShowAt !== null ||
    stay.purgedAt !== null
  )
    return null
  const { now, stayTimes, reminderTime } = timing
  const today = sofiaDateOf(now)
  const { checkInAt, checkOutAt } = effectiveStayTimes(stay, stayTimes)
  const confirmedAt = portalCoversStay(stay, guests, registrations)
    ? (stay.estiPortalConfirmedAt?.toISOString() ?? null)
    : null
  const missing = missingEstiGuests(stay, guests, registrations, today)
  if (
    !confirmedAt &&
    (!missing ||
      !isDue(estiReminderDueAt(stay.arrivalOn, reminderTime, checkInAt), now))
  )
    return null
  const departed = checkOutAt ? checkOutAt <= now : stay.departureOn < today
  const { booked, confirmed } = guestCountStatus(guests, stay)
  return {
    stayId: stay.id,
    shortId: stay.shortId,
    apartmentId: stay.apartmentId,
    arrivalOn: stay.arrivalOn,
    departureOn: stay.leftEarlyOn ?? stay.departureOn,
    booked,
    confirmed,
    missing,
    confirmedAt,
    canConfirm:
      !confirmedAt &&
      departed &&
      stay.apartmentId !== null &&
      !guests.length &&
      !registrations.length,
    // A stale screen may never attest to a different room, dates, guest mix or a newer confirmation.
    revision: JSON.stringify([
      stay.id,
      stay.apartmentId,
      stay.arrivalOn,
      stay.departureOn,
      stay.leftEarlyOn,
      stay.numAdult,
      stay.numChild,
      confirmedAt,
    ]),
  }
}

export type EstiGuestReview = NonNullable<ReturnType<typeof estiGuestReview>>
