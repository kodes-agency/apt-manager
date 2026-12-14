import { describe, expect, test } from 'vitest'
import { ALERT_KINDS } from '#/modules/alerts'
import {
  A10,
  A11,
  STAY_END,
  STAY_START,
  TIMES,
  makeStay,
} from './test-fixtures.test-support'
import { overlapsAnotherStay } from './signals'
import type { AccessSignalKind } from './signals'

// A Record keyed by the union: adding a signal kind without listing it here fails the typecheck.
const SIGNAL_KINDS: Readonly<Record<AccessSignalKind, true>> = {
  stay_unassigned: true,
  times_not_set: true,
  window_invalid: true,
  code_unconfirmed: true,
  code_failed: true,
  held_code: true,
  revoke_unverified: true,
  pin_unavailable: true,
  device_missing: true,
  keypad_nearly_full: true,
}

describe('signal kinds', () => {
  test.each(Object.keys(SIGNAL_KINDS))(
    '%s is an alert kind of the alerts module',
    (kind) => {
      expect(ALERT_KINDS).toContain(kind)
    },
  )
})

describe('overlapsAnotherStay', () => {
  const query = {
    stayId: 'stay-1',
    window: { startsAt: STAY_START, endsAt: STAY_END },
    pointApartmentId: A10,
  }

  test('a booked stay on the same door inside the window overlaps', () => {
    const other = makeStay({ id: 'stay-2', arrivalOn: '2027-01-11' })
    expect(overlapsAnotherStay(query, [other])).toBe(true)
  })

  test('the stay itself, another door, a cancelled stay or a no-show do not count', () => {
    const base = { id: 'stay-2', arrivalOn: '2027-01-11' }
    expect(overlapsAnotherStay(query, [makeStay()])).toBe(false)
    expect(
      overlapsAnotherStay(query, [makeStay({ ...base, apartmentId: A11 })]),
    ).toBe(false)
    expect(
      overlapsAnotherStay(query, [makeStay({ ...base, status: 'cancelled' })]),
    ).toBe(false)
    expect(
      overlapsAnotherStay(query, [makeStay({ ...base, noShowAt: STAY_START })]),
    ).toBe(false)
  })

  test('a stay whose times are not set counts by whole days (errs on the safe side)', () => {
    const other = makeStay({
      id: 'stay-2',
      arrivalOn: '2027-01-12',
      departureOn: '2027-01-13',
      times: { ...TIMES, checkInTime: null },
    })
    expect(overlapsAnotherStay(query, [other])).toBe(true)
  })

  test('a shared point (entrance) counts stays of every apartment', () => {
    const other = makeStay({
      id: 'stay-2',
      arrivalOn: '2027-01-11',
      apartmentId: A11,
    })
    expect(
      overlapsAnotherStay({ ...query, pointApartmentId: null }, [other]),
    ).toBe(true)
  })
})
