import { describe, expect, test } from 'vitest'
import { effectiveStayTimes, linkExpiresAt, settingsStayTimes } from './times'

const SETTINGS = { checkInTime: '15:00', checkOutTime: '11:00' } as const
const DATES = { arrivalOn: '2027-01-10', departureOn: '2027-01-12' } as const

describe('settingsStayTimes', () => {
  test('puts the settings times on the arrival and departure days in Sofia (winter, UTC+2)', () => {
    expect(settingsStayTimes(DATES, SETTINGS)).toEqual({
      checkInAt: new Date('2027-01-10T13:00:00Z'),
      checkOutAt: new Date('2027-01-12T09:00:00Z'),
    })
  })

  test('uses summer time across the March clock change', () => {
    const times = settingsStayTimes(
      { arrivalOn: '2027-03-27', departureOn: '2027-03-28' },
      SETTINGS,
    )
    expect(times.checkInAt).toEqual(new Date('2027-03-27T13:00:00Z'))
    expect(times.checkOutAt).toEqual(new Date('2027-03-28T08:00:00Z'))
  })

  test('a time not set in settings stays empty', () => {
    expect(
      settingsStayTimes(DATES, { checkInTime: null, checkOutTime: '11:00' }),
    ).toEqual({ checkInAt: null, checkOutAt: new Date('2027-01-12T09:00:00Z') })
  })
})

describe('effectiveStayTimes', () => {
  test('without an override the settings times win over stored values', () => {
    const stay = {
      ...DATES,
      timesOverridden: false,
      checkInAt: new Date('2027-01-10T08:00:00Z'),
      checkOutAt: null,
    }
    expect(effectiveStayTimes(stay, SETTINGS)).toEqual(
      settingsStayTimes(DATES, SETTINGS),
    )
  })

  test('an owner override (decision 100) wins over the settings', () => {
    const early = new Date('2027-01-10T09:00:00Z')
    const late = new Date('2027-01-12T12:00:00Z')
    const stay = {
      ...DATES,
      timesOverridden: true,
      checkInAt: early,
      checkOutAt: late,
    }
    expect(effectiveStayTimes(stay, SETTINGS)).toEqual({
      checkInAt: early,
      checkOutAt: late,
    })
  })

  test('an override of one side keeps the settings time for the other', () => {
    const late = new Date('2027-01-12T12:00:00Z')
    const stay = {
      ...DATES,
      timesOverridden: true,
      checkInAt: null,
      checkOutAt: late,
    }
    expect(effectiveStayTimes(stay, SETTINGS)).toEqual({
      checkInAt: new Date('2027-01-10T13:00:00Z'),
      checkOutAt: late,
    })
  })
})

describe('linkExpiresAt', () => {
  test('is 23:59 Sofia time grace days after check-out', () => {
    expect(linkExpiresAt('2027-01-12', 1)).toEqual(
      new Date('2027-01-13T21:59:59.999Z'),
    )
  })

  test('with no grace days it ends on the check-out day', () => {
    expect(linkExpiresAt('2027-07-12', 0)).toEqual(
      new Date('2027-07-12T20:59:59.999Z'),
    )
  })

  test('crosses a month and year end', () => {
    expect(linkExpiresAt('2026-12-31', 2)).toEqual(
      new Date('2027-01-02T21:59:59.999Z'),
    )
  })

  test('a late check-out after the usual expiry moves it to the check-out (D2)', () => {
    const lateCheckOut = new Date('2027-01-14T10:00:00Z')
    expect(linkExpiresAt('2027-01-12', 1, lateCheckOut)).toEqual(lateCheckOut)
  })

  test.each([
    ['a normal check-out', new Date('2027-01-12T09:00:00Z')],
    ['no check-out time', null],
    ['no check-out given', undefined],
  ])('with %s the end of the grace day counts', (_label, checkOutAt) => {
    expect(linkExpiresAt('2027-01-12', 1, checkOutAt)).toEqual(
      new Date('2027-01-13T21:59:59.999Z'),
    )
  })

  test("returns a new Date, never the caller's check-out instance", () => {
    const lateCheckOut = new Date('2027-01-14T10:00:00Z')
    expect(linkExpiresAt('2027-01-12', 0, lateCheckOut)).not.toBe(lateCheckOut)
  })

  test.each([-1, 1.5, Number.NaN, Infinity])(
    'rejects grace days %s',
    (days) => {
      expect(() => linkExpiresAt('2027-01-12', days)).toThrow(RangeError)
    },
  )
})
