import { describe, expect, test } from 'vitest'
import {
  calendarSpan,
  changesOn,
  daySummary,
  matchesStay,
  weekOf,
} from './agenda'

const today = '2027-01-30'
const sample = {
  status: 'confirmed',
  noShow: false,
  arrivalOn: '2027-01-29',
  departureOn: '2027-02-02',
  leftEarlyOn: null,
  apartmentCode: 'A10',
  leadName: 'Example',
  shortId: 'abcd',
  channel: 'direct',
  beds24BookingId: 81234561,
} as const
describe('owner agenda', () => {
  test('the seven occupied nights cross a month boundary and exclude checkout', () => {
    const days = weekOf(today, 0)
    expect(days[6]).toBe('2027-02-05')
    expect(weekOf(today, 1)[0]).toBe('2027-02-06')
    expect(calendarSpan(sample, days)).toEqual({ start: 1, length: 3 })
    expect(calendarSpan({ ...sample, leftEarlyOn: today }, days)).toBeNull()
    expect(
      calendarSpan(
        { ...sample, arrivalOn: days[5], departureOn: '2027-02-15' },
        days,
      ),
    ).toEqual({ start: 6, length: 2 })
  })
  test('a turnover is one arrival and one departure, with only the new visit staying overnight', () => {
    const turnover = { ...sample, arrivalOn: today }
    const departing = { ...sample, leftEarlyOn: today }
    expect(
      changesOn([turnover, departing, { ...turnover, noShow: true }], today),
    ).toEqual([
      { kind: 'Departure', stay: departing },
      { kind: 'Arrival', stay: turnover },
    ])
    expect(
      daySummary(
        [
          turnover,
          { ...sample, leftEarlyOn: today },
          { ...turnover, noShow: true },
          { ...turnover, status: 'cancelled' },
          { ...turnover, status: 'pending' },
        ],
        today,
      ),
    ).toEqual({ arrivals: 1, departures: 1, overnight: 1 })
  })
  test('the room selector and local search both apply', () => {
    expect(matchesStay(sample, 'A10', '#abcd')).toBe(true)
    expect(matchesStay(sample, 'A10', ' EXAMPLE ')).toBe(true)
    expect(matchesStay(sample, 'A11', '')).toBe(false)
    expect(matchesStay({ ...sample, leadName: null }, '', '81234561')).toBe(
      true,
    )
  })
})
