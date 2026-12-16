import type { StayListItem } from '#/server/admin/stays-work'
import { addDays } from '#/shared/sofia-time'
import { stayDates } from './status-words'

type Visit = Pick<
  StayListItem,
  'arrivalOn' | 'departureOn' | 'leftEarlyOn' | 'status' | 'noShow'
>
type Searchable = Pick<
  StayListItem,
  'apartmentCode' | 'leadName' | 'shortId' | 'channel' | 'beds24BookingId'
>
export function weekOf(today: string, offset: number) {
  return Array.from({ length: 7 }, (_, i) => addDays(today, offset * 7 + i))
}
/** A channel date change preserves the owner's earlier mark, which may no longer fit.
 * The arrival and departure boundaries are inclusive, just as on the owner form. */
export function departureConflict(
  stay: Pick<Visit, 'leftEarlyOn' | 'arrivalOn' | 'departureOn'>,
) {
  const early = stay.leftEarlyOn
  return early !== null && (early < stay.arrivalOn || early > stay.departureOn)
}
export function leaving(stay: Visit) {
  return departureConflict(stay)
    ? stay.departureOn
    : (stay.leftEarlyOn ?? stay.departureOn)
}
function booked(stay: Visit) {
  return stay.status === 'confirmed' && !stay.noShow
}
function occupied(stay: Visit, day: string) {
  return stay.arrivalOn <= day && day < leaving(stay)
}
export function daySummary(stays: readonly Visit[], day: string) {
  const guests = stays.filter(booked)
  return {
    arrivals: guests.filter((s) => s.arrivalOn === day).length,
    departures: guests.filter((s) => leaving(s) === day).length,
    overnight: guests.filter((s) => occupied(s, day)).length,
  }
}
/** Show departures first so the hand-off on a same-day changeover is unambiguous. */
export function changesOn<T extends Visit>(stays: readonly T[], day: string) {
  const confirmed = stays.filter(booked)
  return [
    ...confirmed
      .filter((s) => leaving(s) === day)
      .map((stay) => ({ stay, kind: 'Departure' as const })),
    ...confirmed
      .filter((s) => s.arrivalOn === day)
      .map((stay) => ({ stay, kind: 'Arrival' as const })),
  ]
}
export function calendarSpan(stay: Visit, days: readonly string[]) {
  if (!booked(stay)) return null
  const first = days.findIndex((day) => occupied(stay, day))
  if (first < 0) return null
  return {
    start: first + 1,
    length: days.filter((day) => occupied(stay, day)).length,
  }
}

export function matchesStay(stay: Searchable, room: string, query: string) {
  if (room && stay.apartmentCode !== room) return false
  const text = query.trim().replace(/^#/, '').toLowerCase()
  if (!text) return true
  return [
    stay.leadName,
    stay.apartmentCode,
    stay.shortId,
    stay.channel,
    String(stay.beds24BookingId),
  ].some((value) => value?.toLowerCase().includes(text))
}
export function stayLabel(stay: StayListItem, today: string) {
  return [
    stay.apartmentCode,
    stay.leadName ?? '#' + stay.shortId,
    stayDates(stay.arrivalOn, leaving(stay), today),
    departureConflict(stay) ? 'Review early departure' : null,
  ]
    .filter(Boolean)
    .join(' · ')
}
