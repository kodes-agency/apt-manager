import { describe, expect, test } from 'vitest'
import { stayPhase } from './phase'
import type { PhaseSettings, PhaseStay } from './phase'

const STAY: PhaseStay = {
  departureOn: '2027-01-12',
  checkInAt: new Date('2027-01-10T13:00:00Z'),
  checkOutAt: new Date('2027-01-12T09:00:00Z'),
}
const SETTINGS: PhaseSettings = { leadHours: 48, graceDays: 1 }

const at = (iso: string) => new Date(iso)
const phaseAt = (iso: string, stay = STAY, settings = SETTINGS) =>
  stayPhase(stay, settings, at(iso))

describe('stayPhase', () => {
  test.each([
    ['2027-01-01T00:00:00Z', 'upcoming'],
    ['2027-01-08T12:59:59.999Z', 'upcoming'],
    ['2027-01-08T13:00:00Z', 'code_window'],
    ['2027-01-10T12:59:59.999Z', 'code_window'],
    ['2027-01-10T13:00:00Z', 'in_stay'],
    ['2027-01-12T08:59:59.999Z', 'in_stay'],
    ['2027-01-12T09:00:00Z', 'departed'],
    ['2027-01-13T21:59:59.999Z', 'departed'],
    ['2027-01-13T22:00:00Z', 'link_expired'],
  ] as const)('at %s the stay is %s', (iso, phase) => {
    expect(phaseAt(iso)).toEqual({ ok: true, value: phase })
  })

  test('the code window counts real hours across the March clock change', () => {
    // Check-in 15:00 Sofia on 28 March 2027 (summer time) = 12:00 UTC; 48 h earlier is 12:00 UTC on 26 March.
    const stay: PhaseStay = {
      departureOn: '2027-03-30',
      checkInAt: new Date('2027-03-28T12:00:00Z'),
      checkOutAt: new Date('2027-03-30T08:00:00Z'),
    }
    expect(phaseAt('2027-03-26T11:59:59Z', stay).ok).toBe(true)
    expect(phaseAt('2027-03-26T11:59:59Z', stay)).toEqual({
      ok: true,
      value: 'upcoming',
    })
    expect(phaseAt('2027-03-26T12:00:00Z', stay)).toEqual({
      ok: true,
      value: 'code_window',
    })
  })

  test('a lead of zero hours goes straight from upcoming to in stay', () => {
    const settings = { leadHours: 0, graceDays: 1 }
    expect(phaseAt('2027-01-10T12:59:00Z', STAY, settings)).toEqual({
      ok: true,
      value: 'upcoming',
    })
  })

  test('without check-in or check-out times the phase is unknown', () => {
    expect(
      phaseAt('2027-01-09T00:00:00Z', { ...STAY, checkInAt: null }),
    ).toEqual({ ok: false, error: 'times_not_set' })
    expect(
      phaseAt('2027-01-09T00:00:00Z', { ...STAY, checkOutAt: null }),
    ).toEqual({ ok: false, error: 'times_not_set' })
  })

  test('the link expiry is known even without times', () => {
    expect(
      phaseAt('2027-02-01T00:00:00Z', {
        ...STAY,
        checkInAt: null,
        checkOutAt: null,
      }),
    ).toEqual({ ok: true, value: 'link_expired' })
  })

  test('a late check-out override past the link expiry still counts as in stay', () => {
    const stay = { ...STAY, checkOutAt: new Date('2027-01-14T10:00:00Z') }
    expect(phaseAt('2027-01-14T09:00:00Z', stay)).toEqual({
      ok: true,
      value: 'in_stay',
    })
    // D2: the link expiry moves to the late check-out and, like the link, holds through that instant.
    expect(phaseAt('2027-01-14T10:00:00.000Z', stay)).toEqual({
      ok: true,
      value: 'departed',
    })
    expect(phaseAt('2027-01-14T10:00:00.001Z', stay)).toEqual({
      ok: true,
      value: 'link_expired',
    })
  })

  test.each([-1, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects lead hours %s',
    (leadHours) => {
      expect(() =>
        phaseAt('2027-01-09T00:00:00Z', STAY, { leadHours, graceDays: 1 }),
      ).toThrow(RangeError)
    },
  )
})
