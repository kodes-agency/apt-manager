// An override keeps the booked day (decision 100), but one saved before that rule may sit on another Sofia day. The
// times form shows only the time and saves it on the booked day, so it says when a side was stored for another day:
// saving moves it, for example a check-out at 00:30 the day after departure becomes 00:30 on the departure day.
import { sofiaDateOf } from '#/shared/sofia-time'
import { formatDay } from '#/ui'

/** The note under an override side stored for another day than `bookedDay`; null when there is nothing to say. */
export function otherDayNote(
  iso: string | null,
  overridden: boolean,
  bookedDay: string,
): string | null {
  if (!overridden || iso === null) return null
  const storedDay = sofiaDateOf(new Date(iso))
  return storedDay === bookedDay
    ? null
    : `Stored for ${formatDay(storedDay, 'en')}; saving keeps the booked day.`
}
