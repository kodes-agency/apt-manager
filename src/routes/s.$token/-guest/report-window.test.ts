import { describe, expect, test } from 'vitest'
import { clockOffsetMs, isReportOpenAt } from './report-window'

const WINDOW = {
  startsAt: new Date('2027-01-10T13:00:00Z'),
  endsAt: new Date('2027-01-12T09:00:00Z'),
}
const ms = (iso: string) => new Date(iso).getTime()

describe('isReportOpenAt', () => {
  test('closed before the start, open from it, closed again at the end', () => {
    expect(isReportOpenAt(WINDOW, ms('2027-01-10T08:00:00Z'))).toBe(false)
    expect(isReportOpenAt(WINDOW, ms('2027-01-10T12:59:59Z'))).toBe(false)
    expect(isReportOpenAt(WINDOW, ms('2027-01-10T13:00:00Z'))).toBe(true)
    expect(isReportOpenAt(WINDOW, ms('2027-01-12T08:59:59Z'))).toBe(true)
    expect(isReportOpenAt(WINDOW, ms('2027-01-12T09:00:00Z'))).toBe(false)
  })

  test('never open without a window', () => {
    expect(isReportOpenAt(null, ms('2027-01-11T10:00:00Z'))).toBe(false)
  })
})

describe('a phone clock that runs late (GR-5)', () => {
  const TEN_MINUTES = 10 * 60_000
  const serverAtLoad = ms('2027-01-10T12:55:00Z')
  const phoneAtLoad = serverAtLoad - TEN_MINUTES

  test('the offset measured at load moves the phone clock to the server time', () => {
    const offset = clockOffsetMs(new Date(serverAtLoad), phoneAtLoad)
    expect(offset).toBe(TEN_MINUTES)
    // At 13:00 server time the phone reads 12:50: the button opens anyway.
    const phoneNow = ms('2027-01-10T12:50:00Z')
    expect(isReportOpenAt(WINDOW, phoneNow)).toBe(false)
    expect(isReportOpenAt(WINDOW, phoneNow, offset)).toBe(true)
    expect(isReportOpenAt(WINDOW, phoneNow - 1, offset)).toBe(false)
  })

  test('a page shown later than the server made it (a fast phone, a saved copy) is not moved back', () => {
    expect(
      clockOffsetMs(new Date(serverAtLoad), serverAtLoad + TEN_MINUTES),
    ).toBe(0)
  })
})
