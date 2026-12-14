// One way to write a stay row in a test. Every test that needs a stay goes through here, so a column added to `stay`
// later (a required one included) is filled in once, in `stayDefaults`, and not in a dozen hand-written inserts.
// The values are made up: a confirmed Airbnb stay in A10 over two nights in January 2027, in the room of its apartment.
//
// Plain SQL and not the module's table object: nothing outside src/modules/stays may import its schema (the
// dependency rules), and test files reach the same tables the same way.
import { sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import type { AppDb } from '#/platform/db/client'
import { newId } from '#/shared/ids'

/** The `stay` columns a test can set. The first group is NOT NULL without a default, the second falls back to the database default. */
export interface StayRow {
  readonly id: string
  readonly beds24BookingId: number
  readonly beds24RoomId: number
  /** Null for a booking that sits in the virtual room. */
  readonly apartmentId: string | null
  readonly status: string
  readonly beds24Status: string
  readonly channel: string
  readonly arrivalOn: string
  readonly departureOn: string
  readonly beds24ModifiedAt: Date
  readonly lastSyncedAt: Date
  readonly numAdult?: number
  readonly numChild?: number
  readonly leadNameEnc?: string | null
  readonly checkOutAt?: Date | null
  readonly timesOverridden?: boolean
  readonly cancelledAt?: Date | null
  readonly noShowAt?: Date | null
  readonly noShowBy?: string | null
}

// Every property of StayRow must be listed, so a column added to the interface cannot be forgotten here.
const COLUMN_OF: Readonly<Record<keyof StayRow, string>> = {
  id: 'id',
  beds24BookingId: 'beds24_booking_id',
  beds24RoomId: 'beds24_room_id',
  apartmentId: 'apartment_id',
  status: 'status',
  beds24Status: 'beds24_status',
  channel: 'channel',
  arrivalOn: 'arrival_on',
  departureOn: 'departure_on',
  beds24ModifiedAt: 'beds24_modified_at',
  lastSyncedAt: 'last_synced_at',
  numAdult: 'num_adult',
  numChild: 'num_child',
  leadNameEnc: 'lead_name_enc',
  checkOutAt: 'check_out_at',
  timesOverridden: 'times_overridden',
  cancelledAt: 'cancelled_at',
  noShowAt: 'no_show_at',
  noShowBy: 'no_show_by',
}

/** Seeded by migration 0005. */
export const A10_ID = '019b0000-0000-7000-8000-000000000a10'
export const A11_ID = '019b0000-0000-7000-8000-000000000a11'
/** The Beds24 room the seeded stays sit in. */
export const TEST_ROOM_ID = 761494
/** The Beds24 rooms of the seeded apartments (migration 0005) and the virtual Booking.com room (settings). */
const ROOM_OF_APARTMENT: ReadonlyMap<string, number> = new Map([
  [A10_ID, TEST_ROOM_ID],
  [A11_ID, 761495],
])
const VIRTUAL_ROOM_ID = 761531

/** The room a stay in this apartment sits in: the apartment's own, the virtual room for none, else A10's. */
export function roomOfApartment(apartmentId: string | null): number {
  if (apartmentId === null) return VIRTUAL_ROOM_ID
  return ROOM_OF_APARTMENT.get(apartmentId) ?? TEST_ROOM_ID
}

// Booking ids are unique. This counter keeps the stays of one test file apart; the e2e files share one database for
// the whole run, so each of them passes its own range through `beds24BookingId`.
let nextBookingId = 60_000_000

/** What a stay row holds unless the test says otherwise. Add a required column here. */
function stayDefaults(over: Partial<StayRow>): StayRow {
  const now = new Date()
  const status = over.status ?? 'confirmed'
  const apartmentId = over.apartmentId === undefined ? A10_ID : over.apartmentId
  return {
    id: newId(),
    beds24BookingId: (nextBookingId += 1),
    // An explicit beds24RoomId in `over` still wins.
    beds24RoomId: roomOfApartment(apartmentId),
    apartmentId,
    status,
    beds24Status: status === 'cancelled' ? 'cancelled' : 'confirmed',
    channel: 'airbnb',
    arrivalOn: '2027-01-10',
    departureOn: '2027-01-12',
    beds24ModifiedAt: now,
    lastSyncedAt: now,
  }
}

/** A wrapper may pass `apartmentId: over.apartmentId` straight through: unset means the default, null means none. */
function withoutUndefined(over: Partial<StayRow>): Partial<StayRow> {
  const entries: ReadonlyArray<readonly [string, unknown]> =
    Object.entries(over)
  return Object.fromEntries(entries.filter(([, value]) => value !== undefined))
}

function sqlValue(value: unknown): SQL {
  return sql`${value instanceof Date ? value.toISOString() : value}`
}

export interface InsertedStay {
  readonly id: string
  readonly bookingId: number
}

/**
 * Writes one stay, with `over` on top of the defaults, and returns its id and booking id. `db` may be a transaction.
 * Pass `apartmentId: null` for a booking that sits in the virtual room.
 */
export async function insertStay(
  db: AppDb,
  over: Partial<StayRow> = {},
): Promise<InsertedStay> {
  const given = withoutUndefined(over)
  const row: StayRow = { ...stayDefaults(given), ...given }
  const fields = Object.entries(row) as ReadonlyArray<
    readonly [keyof StayRow, unknown]
  >
  const columns = fields.map(([key]) => sql.identifier(COLUMN_OF[key]))
  const values = fields.map(([, value]) => sqlValue(value))
  await db.execute(
    sql`insert into stay (${sql.join(columns, sql`, `)}) values (${sql.join(values, sql`, `)})`,
  )
  return { id: row.id, bookingId: row.beds24BookingId }
}
