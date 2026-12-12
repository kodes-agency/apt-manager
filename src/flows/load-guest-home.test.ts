import { describe, expect, test } from 'vitest'
import { homeNextStep, homeStage, isDepartureDay } from './load-guest-home'

const DATES = { arrivalOn: '2027-01-10', departureOn: '2027-01-12' }
const TIMED = {
  ...DATES,
  checkInAt: new Date('2027-01-10T13:00:00Z'), // 15:00 Sofia
  checkOutAt: new Date('2027-01-12T09:00:00Z'), // 11:00 Sofia
}
const UNTIMED = { ...DATES, checkInAt: null, checkOutAt: null }
const at = (iso: string) => new Date(iso)

describe('homeStage', () => {
  test.each([
    ['the day before arrival', '2027-01-09T20:00:00Z', 'before_arrival'],
    ['the morning of arrival', '2027-01-10T05:00:00Z', 'arrival_day'],
    ['one minute before check-in time', '2027-01-10T12:59:00Z', 'arrival_day'],
    ['at check-in time', '2027-01-10T13:00:00Z', 'during_stay'],
    ['the night between', '2027-01-11T22:00:00Z', 'during_stay'],
    ['one minute before check-out time', '2027-01-12T08:59:00Z', 'during_stay'],
    ['at check-out time', '2027-01-12T09:00:00Z', 'after_stay'],
    ['the day after', '2027-01-13T10:00:00Z', 'after_stay'],
  ])('with times set, %s', (_name, now, stage) => {
    expect(homeStage(TIMED, at(now))).toBe(stage)
  })

  test.each([
    ['2027-01-09T10:00:00Z', 'before_arrival'],
    ['2027-01-10T10:00:00Z', 'arrival_day'],
    ['2027-01-11T10:00:00Z', 'during_stay'],
    ['2027-01-12T10:00:00Z', 'during_stay'],
    ['2027-01-13T10:00:00Z', 'after_stay'],
  ])('without times, at %s', (now, stage) => {
    expect(homeStage(UNTIMED, at(now))).toBe(stage)
  })

  test('a late check-out override keeps the stay going', () => {
    const late = { ...TIMED, checkOutAt: new Date('2027-01-12T15:00:00Z') }
    expect(homeStage(late, at('2027-01-12T10:00:00Z'))).toBe('during_stay')
  })
})

describe('homeNextStep', () => {
  const base = {
    stage: 'before_arrival',
    checkInDone: false,
    waitingForApartment: false,
    departureDay: false,
  } as const
  const lastDay = {
    ...base,
    stage: 'during_stay',
    checkInDone: true,
    departureDay: true,
  } as const

  test.each([
    [{ ...base }, 'check_in'],
    [{ ...base, stage: 'arrival_day' }, 'check_in'],
    [{ ...base, stage: 'during_stay' }, 'check_in'],
    [{ ...base, checkInDone: true }, 'see_code'],
    [{ ...base, checkInDone: true, stage: 'arrival_day' }, 'see_code'],
    [{ ...base, checkInDone: true, stage: 'during_stay' }, 'enjoy'],
    [{ ...base, checkInDone: true, waitingForApartment: true }, 'confirming'],
    [{ ...base, stage: 'after_stay' }, 'thanks'],
    [{ ...base, stage: 'after_stay', checkInDone: true }, 'thanks'],
    [lastDay, 'check_out'],
    // Getting in comes first: a stay that is not checked in, or still waits for its apartment, keeps that step.
    [{ ...lastDay, checkInDone: false }, 'check_in'],
    [{ ...lastDay, waitingForApartment: true }, 'confirming'],
    [{ ...lastDay, stage: 'arrival_day' }, 'see_code'],
  ] as const)('%j gives %s', (input, step) => {
    expect(homeNextStep(input)).toBe(step)
  })
})

describe('isDepartureDay', () => {
  test.each([
    ['the day before departure', '2027-01-11T20:00:00Z', false],
    ['the first minute of the departure day', '2027-01-11T22:00:00Z', true],
    ['the departure morning', '2027-01-12T06:00:00Z', true],
    ['one minute before check-out time', '2027-01-12T08:59:00Z', true],
    ['at check-out time', '2027-01-12T09:00:00Z', false],
    ['the day after', '2027-01-13T06:00:00Z', false],
  ])('with times set, %s', (_name, now, expected) => {
    expect(isDepartureDay(TIMED, at(now))).toBe(expected)
  })

  test('without a check-out time, the whole departure day counts', () => {
    expect(isDepartureDay(UNTIMED, at('2027-01-11T21:59:00Z'))).toBe(false)
    expect(isDepartureDay(UNTIMED, at('2027-01-12T21:59:00Z'))).toBe(true)
    expect(isDepartureDay(UNTIMED, at('2027-01-12T22:00:00Z'))).toBe(false)
  })

  test('a late check-out override moves the end of the departure day state', () => {
    const late = { ...TIMED, checkOutAt: new Date('2027-01-12T15:00:00Z') }
    expect(isDepartureDay(late, at('2027-01-12T12:00:00Z'))).toBe(true)
    expect(isDepartureDay(late, at('2027-01-12T15:00:00Z'))).toBe(false)
  })

  test('a same-day stay is in its departure day only once it has begun', () => {
    const sameDay = {
      arrivalOn: '2027-01-12',
      departureOn: '2027-01-12',
      checkInAt: new Date('2027-01-12T07:00:00Z'), // 09:00 Sofia
      checkOutAt: new Date('2027-01-12T16:00:00Z'), // 18:00 Sofia
    }
    expect(isDepartureDay(sameDay, at('2027-01-12T06:00:00Z'))).toBe(false)
    expect(isDepartureDay(sameDay, at('2027-01-12T07:00:00Z'))).toBe(true)
    expect(isDepartureDay(sameDay, at('2027-01-12T16:00:00Z'))).toBe(false)
  })

  // The clocks change at 01:00 UTC: on 2027-03-28 Sofia goes from UTC+2 to UTC+3, on 2027-10-31 back to UTC+2.
  test.each([
    ['spring: 23:59 Sofia the night before', '2027-03-27T21:59:00Z', false],
    ['spring: 00:30 Sofia on the day', '2027-03-27T22:30:00Z', true],
    ['spring: 10:59 summer time', '2027-03-28T07:59:00Z', true],
    ['spring: 11:00 summer time', '2027-03-28T08:00:00Z', false],
  ])('on a clock-change day, %s', (_name, now, expected) => {
    const spring = {
      arrivalOn: '2027-03-26',
      departureOn: '2027-03-28',
      checkInAt: new Date('2027-03-26T13:00:00Z'),
      checkOutAt: new Date('2027-03-28T08:00:00Z'), // 11:00 Sofia summer time
    }
    expect(isDepartureDay(spring, at(now))).toBe(expected)
  })

  test.each([
    ['autumn: 23:59 Sofia the night before', '2027-10-30T20:59:00Z', false],
    ['autumn: 00:00 Sofia on the day', '2027-10-30T21:00:00Z', true],
    ['autumn: 10:59 winter time', '2027-10-31T08:59:00Z', true],
    ['autumn: 11:00 winter time', '2027-10-31T09:00:00Z', false],
  ])('on a clock-change day, %s', (_name, now, expected) => {
    const autumn = {
      arrivalOn: '2027-10-29',
      departureOn: '2027-10-31',
      checkInAt: new Date('2027-10-29T12:00:00Z'),
      checkOutAt: new Date('2027-10-31T09:00:00Z'), // 11:00 Sofia winter time
    }
    expect(isDepartureDay(autumn, at(now))).toBe(expected)
  })
})
