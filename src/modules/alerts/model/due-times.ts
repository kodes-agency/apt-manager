// When each time-based alert becomes due. Pure: `now` and every setting are passed in. All times are instants; the
// caller works out check-in time (check_in_at) from the stay and the owner's overrides.
import { sofiaDateOf, sofiaWallTime } from '#/shared/sofia-time'

const MS_PER_MINUTE = 60_000
const MS_PER_HOUR = 3_600_000

export interface LinkAlertSettings {
  readonly linkUnopenedHours: number
  readonly checkinMissingHours: number
  readonly lateBookingDelayMinutes: number
}

/** Normal point, or for a late booking the delay after the link was written. Null while no link is written. */
function dueWithLateDelay(
  checkInAt: Date,
  hoursBefore: number,
  linkWrittenAt: Date | null,
  delayMinutes: number,
): Date | null {
  if (linkWrittenAt === null) return null
  const normalPoint = checkInAt.getTime() - hoursBefore * MS_PER_HOUR
  const lateBooking = linkWrittenAt.getTime() > normalPoint
  return new Date(
    lateBooking
      ? linkWrittenAt.getTime() + delayMinutes * MS_PER_MINUTE
      : normalPoint,
  )
}

/** Link not opened: arrival minus `alerts.link_unopened_hours`, or the late-booking delay after the link. */
export function linkUnopenedDueAt(
  checkInAt: Date,
  linkWrittenAt: Date | null,
  settings: LinkAlertSettings,
): Date | null {
  return dueWithLateDelay(
    checkInAt,
    settings.linkUnopenedHours,
    linkWrittenAt,
    settings.lateBookingDelayMinutes,
  )
}

/** Check-in missing (email): arrival minus `alerts.checkin_missing_hours`, or the late-booking delay. */
export function checkinMissingDueAt(
  checkInAt: Date,
  linkWrittenAt: Date | null,
  settings: LinkAlertSettings,
): Date | null {
  return dueWithLateDelay(
    checkInAt,
    settings.checkinMissingHours,
    linkWrittenAt,
    settings.lateBookingDelayMinutes,
  )
}

/**
 * Check-in missing on the arrival day (urgent): `alerts.checkin_missing_urgent_hours` before check-in time. It is
 * held at midnight Sofia of the arrival day, so a very early check-in time still alerts on the arrival day (an
 * assumption: the spec says "on the arrival day"). It has no late-booking delay: it is always about the same moment.
 */
export function checkinMissingUrgentDueAt(
  arrivalOn: string,
  checkInAt: Date,
  urgentHours: number,
): Date {
  const startOfArrivalDay = sofiaWallTime(arrivalOn, '00:00').getTime()
  return new Date(
    Math.max(
      checkInAt.getTime() - urgentHours * MS_PER_HOUR,
      startOfArrivalDay,
    ),
  )
}

/**
 * The ЕСТИ reminder: `esti.reminder_time` (Sofia) on the arrival day, or the stay's check-in time when that comes
 * first (the law asks for the entry "immediately" on accommodation, so a check-in before the reminder time is not
 * waited out). A check-in time that is not on the arrival day is ignored.
 */
export function estiReminderDueAt(
  arrivalOn: string,
  reminderTime: string,
  checkInAt: Date | null = null,
): Date {
  const atReminderTime = sofiaWallTime(arrivalOn, reminderTime)
  const checkInOnArrivalDay =
    checkInAt !== null && sofiaDateOf(checkInAt) === arrivalOn
  return checkInOnArrivalDay && checkInAt.getTime() < atReminderTime.getTime()
    ? checkInAt
    : atReminderTime
}

export interface EstiReminderInput {
  /** Guests with rows pending or exported but not in a submitted batch. */
  readonly guestsNotSubmitted: number
  /** The stay has fewer confirmed guests than `num_adult` + `num_child` (data-model.md; decision 81). */
  readonly guestsMissing: boolean
}

export function needsEstiReminder(input: EstiReminderInput): boolean {
  return input.guestsNotSubmitted > 0 || input.guestsMissing
}

/** True at and after the due time. A null due time (nothing to wait for yet) is never due. */
export function isDue(dueAt: Date | null, now: Date): boolean {
  return dueAt !== null && now.getTime() >= dueAt.getTime()
}

/** Whether check-in time is at most `hours` away, or already past: link write failures are urgent then. */
export function isArrivalWithin(
  checkInAt: Date,
  now: Date,
  hours: number,
): boolean {
  return checkInAt.getTime() - now.getTime() <= hours * MS_PER_HOUR
}

/**
 * Whether a failed guest-link write is urgent: arrival is within `hours` (`alerts.link_failure_urgent_hours`). Without
 * a check-in time the arrival day starts at midnight Sofia, which is never later than any real check-in time, so the
 * missing time can only make the alert more urgent.
 */
export function linkFailureIsUrgent(
  arrivalOn: string,
  checkInAt: Date | null,
  now: Date,
  hours: number,
): boolean {
  return arrivesWithin(arrivalOn, checkInAt, now, hours)
}

/**
 * Whether a stay's arrival is at most `hours` away, or already past. Without a check-in time the arrival day starts
 * at midnight Sofia, which is never later than any real check-in time.
 */
export function arrivesWithin(
  arrivalOn: string,
  checkInAt: Date | null,
  now: Date,
  hours: number,
): boolean {
  const arrivalAt = checkInAt ?? sofiaWallTime(arrivalOn, '00:00')
  return isArrivalWithin(arrivalAt, now, hours)
}
