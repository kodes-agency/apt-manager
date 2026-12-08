// listIgnoredBookings against a real Postgres: what the durable beds24_event rows say the sync ignores right now.
import { inArray, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, afterEach, expect, inject, test } from 'vitest'
import { newId } from '#/shared/ids'
import { listIgnoredBookings } from './ignored-bookings'
import { beds24Event, stay } from './schema'

const db = drizzle(inject('databaseUrl'))
const FIRST = 7_300_000
const BOOKINGS = Array.from({ length: 10 }, (_, i) => FIRST + i)
const SINCE = new Date('2027-01-01T00:00:00Z')
const RECEIVED = new Date('2027-01-05T00:00:00Z')

afterEach(async () => {
  await db.delete(stay).where(inArray(stay.beds24BookingId, BOOKINGS))
  await db.delete(beds24Event).where(inArray(beds24Event.bookingId, BOOKINGS))
})
afterAll(async () => {
  await db.$client.end()
})

async function event(
  bookingId: number,
  minute: number,
  outcome: string,
  note: string | null,
  receivedAt: Date = RECEIVED,
): Promise<void> {
  await db.insert(beds24Event).values({
    id: newId(),
    bookingId,
    modifiedAt: new Date(Date.UTC(2027, 0, 1, 10, minute)),
    source: 'webhook',
    receivedAt,
    outcome,
    note,
  })
}

async function stayFor(bookingId: number): Promise<string> {
  const id = newId()
  await db.execute(sql`
    insert into stay (id, beds24_booking_id, beds24_room_id, status, beds24_status, channel, arrival_on, departure_on,
      num_adult, num_child, beds24_modified_at, last_synced_at)
    values (${id}, ${bookingId}, 761494, 'confirmed', 'confirmed', 'airbnb', '2027-01-10', '2027-01-12', 2, 0,
      '2027-01-01T10:00:00Z', '2027-01-01T10:00:00Z')`)
  return id
}

test('lists bookings whose latest event was ignored for an alerted reason', async () => {
  await event(FIRST, 0, 'ignored', 'unknown_room')
  await event(FIRST + 1, 0, 'ignored', 'other_property')
  await event(FIRST + 2, 0, 'ignored', 'cancelled_before_seen')

  expect(await listIgnoredBookings(db, SINCE)).toEqual([
    { bookingId: FIRST, reason: 'unknown_room', stayId: null },
    { bookingId: FIRST + 1, reason: 'other_property', stayId: null },
  ])
})

test('a booking applied by a later message drops out; a stale or future message changes nothing', async () => {
  await event(FIRST, 0, 'ignored', 'unknown_room')
  await event(FIRST, 5, 'applied', null)
  await event(FIRST + 1, 5, 'ignored', 'unknown_room')
  await event(FIRST + 1, 0, 'stale', null)
  await event(FIRST + 1, 50, 'ignored', 'future_time')

  expect(await listIgnoredBookings(db, SINCE)).toEqual([
    { bookingId: FIRST + 1, reason: 'unknown_room', stayId: null },
  ])
})

test('an owner block is listed only for a booking that was a stay', async () => {
  const stayId = await stayFor(FIRST)
  await event(FIRST, 0, 'applied', null)
  await event(FIRST, 5, 'ignored', 'black')
  await event(FIRST + 1, 0, 'ignored', 'black')

  expect(await listIgnoredBookings(db, SINCE)).toEqual([
    { bookingId: FIRST, reason: 'black', stayId },
  ])
})

test('events received before `since` are not read', async () => {
  await event(FIRST, 0, 'ignored', 'unknown_room', new Date('2026-12-01'))
  expect(await listIgnoredBookings(db, SINCE)).toEqual([])
})

test('a change dated in the future is listed as future_time until a message received later is applied (D3)', async () => {
  const later = new Date(RECEIVED.getTime() + 60_000)
  // Pending: nothing applied since the future-dated change came in (a stale message does not count).
  await event(FIRST, 0, 'applied', null)
  await event(FIRST, 50, 'ignored', 'future_time')
  await event(FIRST, 1, 'stale', null, later)
  // Resolved: a normal change was applied after it.
  await event(FIRST + 1, 50, 'ignored', 'future_time')
  await event(FIRST + 1, 5, 'applied', null, later)
  // Another alerted reason wins: one alert per booking.
  await event(FIRST + 2, 50, 'ignored', 'future_time')
  await event(FIRST + 2, 5, 'ignored', 'unknown_room')

  expect(await listIgnoredBookings(db, SINCE)).toEqual([
    { bookingId: FIRST, reason: 'future_time', stayId: null },
    { bookingId: FIRST + 2, reason: 'unknown_room', stayId: null },
  ])
})

test('a future-dated change received before `since` is not read (D3)', async () => {
  await event(FIRST, 50, 'ignored', 'future_time', new Date('2026-12-01'))
  expect(await listIgnoredBookings(db, SINCE)).toEqual([])
})
