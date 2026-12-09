// The pull's handling of a lost race, with apply-booking and integration_state replaced (the DB test covers the rest).
import { describe, expect, test, vi } from 'vitest'
import { createFakeBookingSource } from '#/integrations/fakes/booking-source'
import type { BookingSnapshot } from '#/modules/stays'
import { pullBookings } from './pull-bookings'
import type { PullBookingsDeps } from './pull-bookings'

const applyBooking = vi.hoisted(() => vi.fn())
const writeStateValue = vi.hoisted(() => vi.fn())
vi.mock('./apply-booking', () => ({ applyBooking }))
vi.mock('#/platform/state/integration-state', () => ({
  readStateValue: vi.fn().mockResolvedValue(null),
  writeStateValue,
}))

const booking = (bookingId: number, minute: number): BookingSnapshot => ({
  bookingId,
  masterId: null,
  propertyId: 369898,
  roomId: 761494,
  status: 'confirmed',
  subStatus: null,
  arrival: '2027-01-10',
  departure: '2027-01-12',
  numAdult: 2,
  numChild: 0,
  leadName: null,
  channel: 'airbnb',
  otaReference: null,
  modifiedAt: new Date(Date.UTC(2027, 0, 1, 10, minute)),
  guestLinkItem: undefined,
})

describe('pullBookings and a lost race', () => {
  test('a conflict fails the pull at that booking and keeps the cursor', async () => {
    applyBooking
      .mockResolvedValueOnce({ kind: 'stale' })
      .mockResolvedValueOnce({ kind: 'conflict', reason: 'lost_race' })
    const source = createFakeBookingSource({
      // Listed newest first: the pull applies the oldest change first.
      bookings: [booking(2, 30), booking(1, 10), booking(3, 50)],
    })
    const deps = {
      source,
      now: () => new Date('2027-01-03T10:00:00Z'),
    } as unknown as PullBookingsDeps

    const result = await pullBookings(deps)

    expect(result).toEqual({
      ok: false,
      failure: { reason: 'apply_conflict', bookingId: 2 },
      ownerFacts: [],
    })
    expect(applyBooking.mock.calls.map(([b]) => b.bookingId)).toEqual([1, 2])
    expect(writeStateValue).not.toHaveBeenCalled()
  })

  test('a failed pull still returns the owner facts collected before it (B4)', async () => {
    applyBooking
      .mockResolvedValueOnce({
        kind: 'ignored',
        reason: 'unknown_room',
        alertOwner: true,
        bookingId: 1,
      })
      .mockResolvedValueOnce({ kind: 'conflict', reason: 'lost_race' })
    const source = createFakeBookingSource({
      bookings: [booking(1, 10), booking(2, 30)],
    })
    const deps = {
      source,
      now: () => new Date('2027-01-03T10:00:00Z'),
    } as unknown as PullBookingsDeps

    const result = await pullBookings(deps)

    expect(result).toEqual({
      ok: false,
      failure: { reason: 'apply_conflict', bookingId: 2 },
      ownerFacts: [{ fact: 'unknown_room', bookingId: 1 }],
    })
  })

  test('the pull reads a same-second tie with its own booking source', async () => {
    applyBooking.mockResolvedValueOnce({ kind: 'stale' })
    const source = createFakeBookingSource({ bookings: [booking(1, 10)] })
    const deps = {
      source,
      now: () => new Date('2027-01-03T10:00:00Z'),
    } as unknown as PullBookingsDeps

    await pullBookings(deps)

    expect(applyBooking.mock.calls[0]?.[2]).toMatchObject({ reader: source })
  })
})
