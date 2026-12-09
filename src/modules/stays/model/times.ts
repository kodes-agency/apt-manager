// A stay's check-in and check-out instants (settings times on the booked days, or the owner's override, decision
// 100) and when its guest link expires (23:59 Sofia time `links.grace_days` after check-out).
import {
  addDays,
  endOfSofiaDay,
  sofiaDateOf,
  sofiaWallTime,
} from '#/shared/sofia-time'

/** `stay.check_in_time` and `stay.check_out_time` ('HH:MM' Sofia time); empty until the owner sets them. */
export interface StayTimeSettings {
  readonly checkInTime: string | null
  readonly checkOutTime: string | null
}

export interface StayDates {
  readonly arrivalOn: string
  readonly departureOn: string
}

export interface StayTimes {
  readonly checkInAt: Date | null
  readonly checkOutAt: Date | null
}

export interface StoredStayTimes extends StayDates, StayTimes {
  readonly timesOverridden: boolean
}

/** The settings times on the arrival and departure days; a time not set gives null. */
export function settingsStayTimes(
  dates: StayDates,
  settings: StayTimeSettings,
): StayTimes {
  return {
    checkInAt:
      settings.checkInTime === null
        ? null
        : sofiaWallTime(dates.arrivalOn, settings.checkInTime),
    checkOutAt:
      settings.checkOutTime === null
        ? null
        : sofiaWallTime(dates.departureOn, settings.checkOutTime),
  }
}

/**
 * An override moves the time only, never the day (decision 100): the check-in stays on the booked arrival day and the
 * check-out on the booked departure day, in Sofia. ЕСТИ is sent the booked day with the override's time, so another
 * day would report a wrong date. A side left null keeps the settings time; an unreadable instant is the write's to
 * refuse (as invalid times).
 */
export function overrideKeepsBookedDays(
  times: StayTimes,
  dates: StayDates,
): boolean {
  const onDay = (at: Date | null, day: string): boolean =>
    at === null || Number.isNaN(at.getTime()) || sofiaDateOf(at) === day
  return (
    onDay(times.checkInAt, dates.arrivalOn) &&
    onDay(times.checkOutAt, dates.departureOn)
  )
}

/**
 * The times that count for a stay. With `times_overridden` the stored instants win; a side the owner left empty
 * falls back to the settings time, so an override of only the check-out keeps the normal check-in.
 */
export function effectiveStayTimes(
  stay: StoredStayTimes,
  settings: StayTimeSettings,
): StayTimes {
  const fromSettings = settingsStayTimes(stay, settings)
  if (!stay.timesOverridden) return fromSettings
  return {
    checkInAt: stay.checkInAt ?? fromSettings.checkInAt,
    checkOutAt: stay.checkOutAt ?? fromSettings.checkOutAt,
  }
}

/**
 * The last moment the guest link works: 23:59:59.999 Sofia time `graceDays` after the check-out day, or the
 * effective check-out if a late check-out override is later still, so the link never dies while the guest is in.
 * The one copy of this rule: guest-links and the phase use it.
 */
export function linkExpiresAt(
  departureOn: string,
  graceDays: number,
  checkOutAt?: Date | null,
): Date {
  if (!Number.isSafeInteger(graceDays) || graceDays < 0) {
    throw new RangeError('links.grace_days must be a whole number ≥ 0')
  }
  const endOfGrace = endOfSofiaDay(addDays(departureOn, graceDays))
  const latest =
    checkOutAt != null && checkOutAt.getTime() > endOfGrace.getTime()
      ? checkOutAt
      : endOfGrace
  return new Date(latest.getTime())
}
