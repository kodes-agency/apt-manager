// When a stay's personal data is due for the purge (data-model.md, Retention; decisions 88, 102): pure rule tests.
import { describe, expect, test } from 'vitest'
import { stayPurgeReason } from './purge-expired'
import type { PurgeStayFacts } from './purge-expired'

const RETENTION = { idDays: 730, cancelledGraceDays: 7 }
const BOOKED: PurgeStayFacts = {
  status: 'confirmed',
  departureOn: '2027-01-12',
  cancelledAt: null,
  noShowAt: null,
}
const CANCELLED_AT = new Date('2027-01-02T10:00:00Z')

describe('stayPurgeReason', () => {
  test('a booked stay is kept until check-out day + id_days (Sofia days), then purged', () => {
    // 2027-01-12 + 730 days = 2029-01-11 (2028 is a leap year).
    expect(
      stayPurgeReason(
        BOOKED,
        false,
        RETENTION,
        new Date('2029-01-10T21:59:00Z'),
      ),
    ).toBeNull()
    expect(
      stayPurgeReason(
        BOOKED,
        false,
        RETENTION,
        new Date('2029-01-10T22:30:00Z'),
      ),
    ).toBe('retention')
  })

  test('a cancelled stay with nothing reported goes after the grace period', () => {
    const cancelled = {
      ...BOOKED,
      status: 'cancelled',
      cancelledAt: CANCELLED_AT,
    } as const

    expect(
      stayPurgeReason(
        cancelled,
        false,
        RETENTION,
        new Date('2027-01-09T09:59:00Z'),
      ),
    ).toBeNull()
    expect(
      stayPurgeReason(
        cancelled,
        false,
        RETENTION,
        new Date('2027-01-09T10:00:00Z'),
      ),
    ).toBe('cancelled_grace')
  })

  test('a cancelled stay with something reported to ЕСТИ waits for the normal retention', () => {
    const cancelled = {
      ...BOOKED,
      status: 'cancelled',
      cancelledAt: CANCELLED_AT,
    } as const

    expect(
      stayPurgeReason(
        cancelled,
        true,
        RETENTION,
        new Date('2027-06-01T00:00:00Z'),
      ),
    ).toBeNull()
    expect(
      stayPurgeReason(
        cancelled,
        true,
        RETENTION,
        new Date('2029-01-11T12:00:00Z'),
      ),
    ).toBe('retention')
  })

  test('a no-show counts from the no-show mark', () => {
    const noShow = { ...BOOKED, noShowAt: new Date('2027-01-11T08:00:00Z') }

    expect(
      stayPurgeReason(
        noShow,
        false,
        RETENTION,
        new Date('2027-01-18T07:59:00Z'),
      ),
    ).toBeNull()
    expect(
      stayPurgeReason(
        noShow,
        false,
        RETENTION,
        new Date('2027-01-18T08:00:00Z'),
      ),
    ).toBe('cancelled_grace')
  })

  test('a reinstated stay (booked again, cancelled_at left over) is not cut short', () => {
    const reinstated = { ...BOOKED, cancelledAt: CANCELLED_AT }

    expect(
      stayPurgeReason(
        reinstated,
        false,
        RETENTION,
        new Date('2027-03-01T00:00:00Z'),
      ),
    ).toBeNull()
  })

  test('a grace of 0 days purges a cancelled stay at the next run', () => {
    const cancelled = {
      ...BOOKED,
      status: 'cancelled',
      cancelledAt: CANCELLED_AT,
    } as const

    expect(
      stayPurgeReason(
        cancelled,
        false,
        { idDays: 730, cancelledGraceDays: 0 },
        CANCELLED_AT,
      ),
    ).toBe('cancelled_grace')
  })

  test('a cancelled stay without a cancellation time falls back to the normal retention', () => {
    const cancelled = { ...BOOKED, status: 'cancelled' } as const

    expect(
      stayPurgeReason(
        cancelled,
        false,
        RETENTION,
        new Date('2028-01-01T00:00:00Z'),
      ),
    ).toBeNull()
  })
})
