// Own arrival and departure dates of a guest added later (decision 81): they must lie inside the stay.
// Empty dates mean "the whole stay"; each missing one is filled from the stay (ЕСТИ rows use the result).
import { compareDays, isCalendarDay } from '#/shared/sofia-time'
import type { FieldError } from './identity'

export interface StayDates {
  readonly arrivalOn: string
  readonly departureOn: string
}
export interface GuestOwnDates {
  readonly arrivalOn?: string | null
  readonly departureOn?: string | null
}

/** The dates the ЕСТИ row uses: the guest's own, defaulting to the stay's per date. */
export function effectiveGuestDates(
  stay: StayDates,
  guest: GuestOwnDates,
): StayDates {
  return {
    arrivalOn: guest.arrivalOn ?? stay.arrivalOn,
    departureOn: guest.departureOn ?? stay.departureOn,
  }
}

function rangeErrors(
  field: 'arrivalOn' | 'departureOn',
  day: string,
  stay: StayDates,
): readonly FieldError[] {
  const prefix = field === 'arrivalOn' ? 'arrival' : 'departure'
  if (!isCalendarDay(day)) return [{ field, code: 'date_invalid' }]
  if (compareDays(day, stay.arrivalOn) < 0)
    return [{ field, code: `${prefix}_before_stay` }]
  if (compareDays(day, stay.departureOn) > 0)
    return [{ field, code: `${prefix}_after_stay` }]
  return []
}

/** Errors for the guest's own dates; empty when they are absent or fit inside the stay with at least one night. */
export function validateGuestDates(
  stay: StayDates,
  guest: GuestOwnDates,
): readonly FieldError[] {
  const arrival = guest.arrivalOn ?? null
  const departure = guest.departureOn ?? null
  const rangeProblems = [
    ...(arrival === null ? [] : rangeErrors('arrivalOn', arrival, stay)),
    ...(departure === null ? [] : rangeErrors('departureOn', departure, stay)),
  ]
  if (rangeProblems.some((e) => e.code === 'date_invalid')) return rangeProblems
  const effective = effectiveGuestDates(stay, guest)
  const lessThanANight =
    compareDays(effective.departureOn, effective.arrivalOn) <= 0
  return lessThanANight
    ? [
        ...rangeProblems,
        { field: 'departureOn', code: 'departure_not_after_arrival' },
      ]
    : rangeProblems
}
