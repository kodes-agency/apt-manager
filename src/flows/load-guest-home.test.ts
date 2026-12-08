import { describe, expect, test } from 'vitest'
import { homeNextStep, homeStage } from './load-guest-home'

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
  ] as const)('%j gives %s', (input, step) => {
    expect(homeNextStep(input)).toBe(step)
  })
})
