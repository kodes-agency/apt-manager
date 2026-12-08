import { describe, expect, test } from 'vitest'
import { effectiveGuestDates, validateGuestDates } from './guest-dates'

const STAY = { arrivalOn: '2027-03-10', departureOn: '2027-03-15' }
const codes = (guest: Parameters<typeof validateGuestDates>[1]) =>
  validateGuestDates(STAY, guest).map((e) => `${e.field}:${e.code}`)

describe('validateGuestDates', () => {
  test('no own dates means the whole stay and is fine', () => {
    expect(codes({ arrivalOn: null, departureOn: null })).toEqual([])
    expect(codes({})).toEqual([])
  })

  test('own dates inside the stay are fine, including both edges', () => {
    expect(
      codes({ arrivalOn: '2027-03-12', departureOn: '2027-03-14' }),
    ).toEqual([])
    expect(
      codes({ arrivalOn: '2027-03-10', departureOn: '2027-03-15' }),
    ).toEqual([])
  })

  test('arriving before the stay or after its departure is rejected', () => {
    expect(codes({ arrivalOn: '2027-03-09', departureOn: null })).toEqual([
      'arrivalOn:arrival_before_stay',
    ])
    expect(codes({ arrivalOn: '2027-03-16', departureOn: null })).toEqual([
      'arrivalOn:arrival_after_stay',
      'departureOn:departure_not_after_arrival',
    ])
  })

  test('leaving after the stay or before its arrival is rejected', () => {
    expect(codes({ arrivalOn: null, departureOn: '2027-03-16' })).toEqual([
      'departureOn:departure_after_stay',
    ])
    expect(codes({ arrivalOn: null, departureOn: '2027-03-09' })).toEqual([
      'departureOn:departure_before_stay',
      'departureOn:departure_not_after_arrival',
    ])
  })

  test('a guest must stay at least one night', () => {
    expect(
      codes({ arrivalOn: '2027-03-12', departureOn: '2027-03-12' }),
    ).toEqual(['departureOn:departure_not_after_arrival'])
    expect(
      codes({ arrivalOn: '2027-03-13', departureOn: '2027-03-12' }),
    ).toEqual(['departureOn:departure_not_after_arrival'])
  })

  test('one own date is checked against the stay date that fills the gap', () => {
    expect(codes({ arrivalOn: '2027-03-14', departureOn: null })).toEqual([])
    expect(codes({ arrivalOn: '2027-03-15', departureOn: null })).toEqual([
      'departureOn:departure_not_after_arrival',
    ])
  })

  test('rejects dates that do not exist', () => {
    expect(codes({ arrivalOn: '2027-02-30', departureOn: null })).toEqual([
      'arrivalOn:date_invalid',
    ])
    expect(codes({ arrivalOn: null, departureOn: 'soon' })).toEqual([
      'departureOn:date_invalid',
    ])
  })
})

describe('effectiveGuestDates', () => {
  test('fills each missing date from the stay', () => {
    expect(
      effectiveGuestDates(STAY, { arrivalOn: null, departureOn: null }),
    ).toEqual(STAY)
    expect(
      effectiveGuestDates(STAY, { arrivalOn: '2027-03-12', departureOn: null }),
    ).toEqual({
      arrivalOn: '2027-03-12',
      departureOn: '2027-03-15',
    })
  })
})
