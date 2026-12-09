// The reconcile pull against a real Postgres and the fake booking source: the cursor in integration_state moves only
// after every listed booking was applied, with an overlap, and a failed pull leaves a fact for the owner alert.
import { z } from 'zod'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import {
  applyDeps,
  at,
  captureLogs,
  cipher,
  db,
  eventsOf,
  fakeSource,
  SHORT_LOCK_WAIT_MS,
  holdStayLock,
  minutesAfter,
  newBookingId,
  resetTables,
  snapshot,
  stayIdOf,
  stayOf,
} from './beds24-flows.test-support'
import { applyBooking } from './apply-booking'
import { readStateValue } from '#/platform/state/integration-state'
import {
  FIRST_PULL_SINCE,
  PULL_CURSOR_KEY,
  PULL_OVERLAP_MINUTES,
  pullBookings,
} from './pull-bookings'
import type { PullBookingsDeps } from './pull-bookings'
import type { FakeBookingSource } from '#/integrations/fakes/booking-source'

beforeEach(resetTables)
afterAll(async () => {
  await resetTables()
  await db.$client.end()
})

const RUN_1 = at('2027-01-03T10:00:00Z')
const RUN_2 = at('2027-01-03T10:15:00Z')
const cursorSchema = z.object({ at: z.string() })

const deps = (
  source: FakeBookingSource,
  now: Date,
  over: Partial<PullBookingsDeps> = {},
): PullBookingsDeps => ({ ...applyDeps(now), source, ...over })

const SHORT_WAIT = { lockWaitMs: SHORT_LOCK_WAIT_MS }

async function storedCursor(): Promise<string | null> {
  return (await readStateValue(db, PULL_CURSOR_KEY, cursorSchema))?.at ?? null
}

function listQueries(source: FakeBookingSource) {
  return source
    .calls()
    .filter((c) => c.method === 'listChanged')
    .map((c) => c.arg)
}

describe('pullBookings', () => {
  test('the first pull lists from the start, applies every booking and stores the cursor', async () => {
    const a = newBookingId()
    const b = newBookingId()
    const source = fakeSource([
      snapshot({ bookingId: a }),
      snapshot({ bookingId: b, status: 'request' }),
    ])

    const result = await pullBookings(deps(source, RUN_1))

    expect(result).toMatchObject({
      ok: true,
      counts: { listed: 2, applied: 2, alreadyRecorded: 0 },
    })
    expect(listQueries(source)).toEqual([
      { modifiedSince: FIRST_PULL_SINCE, departureFrom: '2027-01-02' },
    ])
    expect(await stayOf(a)).toMatchObject({ status: 'confirmed' })
    expect(await stayOf(b)).toMatchObject({ status: 'pending' })
    expect(await eventsOf(a)).toEqual([{ outcome: 'applied', source: 'pull' }])
    expect(await storedCursor()).toBe(RUN_1.toISOString())
  })

  test('the next pull starts at the cursor minus the overlap; a repeat is already recorded', async () => {
    const a = newBookingId()
    const source = fakeSource([
      snapshot({ bookingId: a, modifiedAt: at('2027-01-03T09:00:00Z') }),
    ])
    await pullBookings(deps(source, RUN_1))
    // A change the webhook missed.
    source.seed(
      snapshot({
        bookingId: a,
        modifiedAt: at('2027-01-03T10:05:00Z'),
        numAdult: 3,
      }),
    )

    const result = await pullBookings(deps(source, RUN_2))

    expect(listQueries(source).at(1)).toEqual({
      modifiedSince: minutesAfter(RUN_1, -PULL_OVERLAP_MINUTES),
      departureFrom: '2027-01-02',
    })
    expect(result).toMatchObject({ ok: true, counts: { applied: 1 } })
    expect(await stayOf(a)).toMatchObject({ numAdult: 3 })
    expect(await storedCursor()).toBe(RUN_2.toISOString())

    const again = await pullBookings(deps(source, minutesAfter(RUN_2, 15)))
    expect(again).toMatchObject({
      ok: true,
      counts: { listed: 1, applied: 0, alreadyRecorded: 1 },
    })
  })

  test('a Beds24 failure leaves the cursor and returns the fact for the owner alert', async () => {
    const source = fakeSource([snapshot({ bookingId: newBookingId() })])
    await pullBookings(deps(source, RUN_1))
    source.failNext('listChanged', {
      kind: 'invalid_response',
      detail: 'A booking did not map',
    })

    const result = await pullBookings(deps(source, RUN_2))

    expect(result).toEqual({
      ok: false,
      failure: { reason: 'source_error', kind: 'invalid_response' },
      ownerFacts: [],
    })
    expect(await storedCursor()).toBe(RUN_1.toISOString())
  })

  test('applies the readable bookings, keeps the cursor and fails naming the booking that does not map (L4-01)', async () => {
    const a = newBookingId()
    const odd = newBookingId()
    const source = fakeSource([snapshot({ bookingId: a })])
    source.seedInvalid({ bookingId: odd, fields: ['arrival (invalid_format)'] })

    let result: Awaited<ReturnType<typeof pullBookings>> | undefined
    const logs = await captureLogs(async () => {
      result = await pullBookings(deps(source, RUN_1))
    })

    expect(result).toMatchObject({
      ok: false,
      failure: { reason: 'unreadable_booking', bookingIds: [odd], unnamed: 0 },
    })
    expect(await stayOf(a)).toMatchObject({ status: 'confirmed' })
    // First pull: the cursor stays empty, so the next pull lists everything again instead of moving past the booking.
    expect(await storedCursor()).toBeNull()
    expect(logs).toContain('beds24_pull_failed')
    expect(logs).toContain(String(odd))

    const next = await pullBookings(deps(source, RUN_2))
    expect(listQueries(source).at(1)).toMatchObject({
      modifiedSince: FIRST_PULL_SINCE,
    })
    expect(next).toMatchObject({
      ok: false,
      failure: { reason: 'unreadable_booking', bookingIds: [odd] },
    })
    expect(await eventsOf(a)).toEqual([{ outcome: 'applied', source: 'pull' }])
  })

  test('the cursor stays where it was while a booking does not map, and moves once it does', async () => {
    const a = newBookingId()
    const odd = newBookingId()
    const source = fakeSource([snapshot({ bookingId: a })])
    await pullBookings(deps(source, RUN_1))
    source.seedInvalid({ bookingId: odd, fields: ['departure (invalid_type)'] })

    const failed = await pullBookings(deps(source, RUN_2))
    expect(failed).toMatchObject({
      ok: false,
      failure: { reason: 'unreadable_booking', bookingIds: [odd] },
    })
    expect(await storedCursor()).toBe(RUN_1.toISOString())

    const fixed = fakeSource([snapshot({ bookingId: a })])
    const result = await pullBookings(deps(fixed, minutesAfter(RUN_2, 15)))
    expect(result).toMatchObject({ ok: true })
    expect(await storedCursor()).toBe(minutesAfter(RUN_2, 15).toISOString())
  })

  test('a booking with no readable id is counted, not named', async () => {
    const source = fakeSource([])
    source.seedInvalid({ bookingId: null, fields: ['id (invalid_type)'] })

    const result = await pullBookings(deps(source, RUN_1))

    expect(result).toMatchObject({
      ok: false,
      failure: { reason: 'unreadable_booking', bookingIds: [], unnamed: 1 },
    })
  })

  test('an apply that fails part-way leaves the cursor; the next pull applies everything', async () => {
    const a = newBookingId()
    const b = newBookingId()
    const source = fakeSource([
      snapshot({ bookingId: a, modifiedAt: at('2027-01-03T08:00:00Z') }),
      snapshot({
        bookingId: b,
        modifiedAt: at('2027-01-03T09:00:00Z'),
        leadName: 'Boom',
      }),
    ])
    // The second booking's write fails (as a lost database connection would).
    const failSecond: PullBookingsDeps = {
      ...deps(source, RUN_1),
      cipher: {
        decrypt: cipher.decrypt,
        encrypt: (where, plaintext) => {
          if (plaintext === 'Boom') throw new Error('database went away')
          return cipher.encrypt(where, plaintext)
        },
      },
    }

    await expect(pullBookings(failSecond)).rejects.toThrow('database went away')
    expect(await stayOf(a)).not.toBeNull()
    expect(await stayOf(b)).toBeNull()
    expect(await storedCursor()).toBeNull()

    const result = await pullBookings(deps(source, RUN_2))
    expect(result).toMatchObject({
      ok: true,
      counts: { listed: 2, applied: 1, alreadyRecorded: 1 },
    })
    expect(await stayOf(b)).not.toBeNull()
    expect(await storedCursor()).toBe(RUN_2.toISOString())
  })

  test('a stay held past the lock wait by a Beds24 write is skipped and logged; the pull applies the rest and succeeds (D6)', async () => {
    const known = snapshot({
      bookingId: newBookingId(),
      modifiedAt: at('2027-01-01T09:00:00Z'),
    })
    await applyBooking(known, 'webhook', applyDeps())
    const held = await holdStayLock(await stayIdOf(known.bookingId))
    const changed = {
      ...known,
      modifiedAt: at('2027-01-02T09:00:00Z'),
      numAdult: 3,
    }
    const fresh = snapshot({
      bookingId: newBookingId(),
      modifiedAt: at('2027-01-02T10:00:00Z'),
      roomId: 761495,
    })
    const source = fakeSource([changed, fresh])

    let result: Awaited<ReturnType<typeof pullBookings>> | undefined
    const logs = await captureLogs(async () => {
      result = await pullBookings(deps(source, RUN_1, SHORT_WAIT))
    })
    await held.release()

    expect(result).toMatchObject({
      ok: true,
      counts: { listed: 2, applied: 1, skipped: 1 },
    })
    expect(logs).toMatch(
      new RegExp(
        `beds24_pull_booking_skipped.*"bookingId":${known.bookingId}.*"reason":"lock_timeout"`,
      ),
    )
    expect(await stayOf(fresh.bookingId)).not.toBeNull()
    expect(await stayOf(known.bookingId)).toMatchObject({ numAdult: 2 })
  }, 20_000)

  test('the cursor never passes a skipped booking: the next pull lists and applies it, even beyond the overlap (D6)', async () => {
    const known = snapshot({
      bookingId: newBookingId(),
      modifiedAt: at('2026-12-30T09:00:00Z'),
    })
    await applyBooking(known, 'webhook', applyDeps())
    // Changed three days before the pull: older than the cursor minus the 12-hour overlap.
    const changed = {
      ...known,
      modifiedAt: at('2026-12-31T09:00:00Z'),
      numAdult: 3,
    }
    const source = fakeSource([changed])
    const held = await holdStayLock(await stayIdOf(known.bookingId))
    const skipped = await pullBookings(deps(source, RUN_1, SHORT_WAIT))
    await held.release()
    expect(skipped).toMatchObject({ ok: true, counts: { skipped: 1 } })
    expect(
      new Date((await storedCursor()) ?? '').getTime(),
    ).toBeLessThanOrEqual(changed.modifiedAt.getTime())

    const next = await pullBookings(deps(source, RUN_2))

    expect(next).toMatchObject({ ok: true, counts: { applied: 1, skipped: 0 } })
    expect(await stayOf(known.bookingId)).toMatchObject({ numAdult: 3 })
    expect(await storedCursor()).toBe(RUN_2.toISOString())
  }, 20_000)

  test('returns the owner facts: unassigned stays and ignored bookings that need an alert', async () => {
    const unassigned = newBookingId()
    const unknownRoom = newBookingId()
    const source = fakeSource([
      snapshot({ bookingId: unassigned, roomId: 761531 }),
      snapshot({ bookingId: unknownRoom, roomId: 1 }),
    ])
    const result = await pullBookings(deps(source, RUN_1))
    expect(result.ok && result.ownerFacts).toEqual([
      {
        bookingId: unassigned,
        fact: 'waiting_for_apartment',
        stayId: await stayIdOf(unassigned),
      },
      { bookingId: unknownRoom, fact: 'unknown_room' },
    ])
  })
})
