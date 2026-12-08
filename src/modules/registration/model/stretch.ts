// The days one guest is reported for: their own dates (decision 81) clamped to the stay, shortened by "left early".
// Pure calendar-day maths; times are added by the content builder.
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { compareDays, isCalendarDay } from '#/shared/sofia-time'
import { contentIssue } from './content-issue'
import type { ContentIssue } from './content-issue'
import type { PlanGuest, PlanStay } from './types'

export type GuestStretch =
  | {
      readonly kind: 'stays'
      readonly arrivalOn: string
      readonly departureOn: string
      /** "Left early" on the guest's arrival day itself (see LEFT_ON_ARRIVAL_DAY_RULE). */
      readonly leftOnArrivalDay: boolean
    }
  /** The stay was marked "left early" before this guest's own arrival: the guest never came (a removal). */
  | { readonly kind: 'not_arrived' }

const later = (a: string, b: string): string => (compareDays(a, b) >= 0 ? a : b)
const earlier = (a: string, b: string): string =>
  compareDays(a, b) <= 0 ? a : b

/**
 * The guest's own dates, each clamped into the stay's (a booking moved or shortened after the guest was added),
 * so a row is never reported outside the stay. Own dates that no longer overlap the stay at all are an
 * `invalid_dates`/`guestDates` issue: the owner must fix the guest's dates; nothing is guessed (M4).
 */
function clampedDates(
  stay: PlanStay,
  guest: PlanGuest,
): Result<{ arrivalOn: string; departureOn: string }, ContentIssue> {
  const own = [guest.arrivalOn, guest.departureOn].filter((d) => d !== null)
  if (![stay.arrivalOn, stay.departureOn, ...own].every(isCalendarDay))
    return err(contentIssue('invalid_dates', 'date'))
  if (compareDays(stay.arrivalOn, stay.departureOn) >= 0)
    return err(contentIssue('invalid_dates', 'departure'))
  const arrivalOn = later(guest.arrivalOn ?? stay.arrivalOn, stay.arrivalOn)
  const departureOn = earlier(
    guest.departureOn ?? stay.departureOn,
    stay.departureOn,
  )
  if (compareDays(arrivalOn, departureOn) >= 0)
    return err(contentIssue('invalid_dates', 'guestDates'))
  return ok({ arrivalOn, departureOn })
}

/**
 * The guest's stretch. A "left early" date after the guest's departure changes nothing; one before the stay's
 * arrival is a data error (blocked, never a mass DEL); one before this guest's own arrival means they never came.
 */
export function guestStretch(
  stay: PlanStay,
  guest: PlanGuest,
): Result<GuestStretch, ContentIssue> {
  const dates = clampedDates(stay, guest)
  if (!dates.ok) return dates
  const { arrivalOn, departureOn } = dates.value
  const early = stay.leftEarlyOn
  if (early !== null && !isCalendarDay(early))
    return err(contentIssue('invalid_dates', 'leftEarly'))
  if (early === null || compareDays(early, departureOn) >= 0)
    return ok({
      kind: 'stays',
      arrivalOn,
      departureOn,
      leftOnArrivalDay: false,
    })
  if (compareDays(early, stay.arrivalOn) < 0)
    return err(contentIssue('invalid_dates', 'leftEarly'))
  if (compareDays(early, arrivalOn) < 0) return ok({ kind: 'not_arrived' })
  return ok({
    kind: 'stays',
    arrivalOn,
    departureOn: early,
    leftOnArrivalDay: early === arrivalOn,
  })
}
