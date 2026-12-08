// The Beds24 bookings the sync is ignoring right now and that the owner must hear about (spec 7.1 "Other room or
// property: ignore and alert"; review wave 4, B4). Read from the durable beds24_event rows, not from one apply's
// outcome, so an alert survives a failed pull, a lost webhook answer and every later `already_recorded` delivery.
// A change dated in the future is listed too, until a later change is applied (review D3).
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { StaysDb } from './repo'

/**
 * The ignore reasons (beds24_event.note) that need the owner. `black`: a stay that turned into an owner block.
 * `future_time`: a change dated more than 5 minutes ahead, not applied (review D3).
 */
export const ALERTED_IGNORE_REASONS = [
  'unknown_room',
  'other_property',
  'black',
  'future_time',
] as const
export type AlertedIgnoreReason = (typeof ALERTED_IGNORE_REASONS)[number]

export interface IgnoredBooking {
  readonly bookingId: number
  readonly reason: AlertedIgnoreReason
  /** The booking's stay, if it ever was one (always set for `black`). */
  readonly stayId: string | null
}

const rowsSchema = z.array(
  z.object({
    booking_id: z.coerce.number().int().positive(),
    outcome: z.string(),
    note: z.string().nullable(),
    stay_id: z.string().nullable(),
  }),
)

const alertedReasonOf = (note: string | null): AlertedIgnoreReason | null =>
  ALERTED_IGNORE_REASONS.find((reason) => reason === note) ?? null

/**
 * Per booking, its latest event (by Beds24 modifiedTime) received since `since`, `future_time` events left out (their
 * time says nothing about the order); listed when that event was ignored for an alerted reason. A later applied
 * message takes it off the list. An owner block is listed only for a booking that was a stay.
 */
async function latestIgnored(
  db: StaysDb,
  since: Date,
): Promise<readonly IgnoredBooking[]> {
  const result = await db.execute(sql`
    select distinct on (e.booking_id) e.booking_id, e.outcome, e.note, s.id as stay_id
    from beds24_event e
    left join stay s on s.beds24_booking_id = e.booking_id
    where e.received_at >= ${since.toISOString()}::timestamptz
      and e.note is distinct from 'future_time'
    order by e.booking_id, e.modified_at desc`)
  return rowsSchema.parse(result.rows).flatMap((row): IgnoredBooking[] => {
    const reason = alertedReasonOf(row.note)
    if (row.outcome !== 'ignored' || reason === null) return []
    if (reason === 'black' && row.stay_id === null) return []
    return [{ bookingId: row.booking_id, reason, stayId: row.stay_id }]
  })
}

/**
 * Bookings with a change dated in the future (`future_time`) received since `since` and no applied message received
 * after it (review D3): that change was dropped, and only a later normal change (or the same change applied once its
 * time has come) settles the booking again.
 */
async function pendingFutureTime(
  db: StaysDb,
  since: Date,
): Promise<readonly IgnoredBooking[]> {
  const result = await db.execute(sql`
    select distinct f.booking_id, f.outcome, f.note, s.id as stay_id
    from beds24_event f
    left join stay s on s.beds24_booking_id = f.booking_id
    where f.received_at >= ${since.toISOString()}::timestamptz
      and f.outcome = 'ignored' and f.note = 'future_time'
      and not exists (
        select 1 from beds24_event a
        where a.booking_id = f.booking_id and a.outcome = 'applied' and a.received_at > f.received_at)
    order by f.booking_id`)
  return rowsSchema.parse(result.rows).map((row) => ({
    bookingId: row.booking_id,
    reason: 'future_time',
    stayId: row.stay_id,
  }))
}

/**
 * The bookings the sync ignores now and the owner must hear about, one entry per booking, by booking id. A room,
 * property or owner-block reason wins over `future_time` for the same booking (one alert per booking).
 */
export async function listIgnoredBookings(
  db: StaysDb,
  since: Date,
): Promise<readonly IgnoredBooking[]> {
  const latest = await latestIgnored(db, since)
  const listed = new Set(latest.map((b) => b.bookingId))
  const future = (await pendingFutureTime(db, since)).filter(
    (b) => !listed.has(b.bookingId),
  )
  return [...latest, ...future].sort((a, b) => a.bookingId - b.bookingId)
}
