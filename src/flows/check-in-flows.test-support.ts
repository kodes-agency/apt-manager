// Test support for the check-in, erasure and purge flow database tests: rows written with plain SQL (the flows folder
// may not reach module schemas), made-up identities, and helpers that read stored rows back raw. Test support only;
// nothing in the app imports this file.
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { inject, vi } from 'vitest'
import { resetDatabase } from '#/platform/db/reset-database.test-support'
import { createFieldCipher } from '#/platform/crypto/field-encryption'
import { newId } from '#/shared/ids'
import { lockStayCheckIn } from './check-in-support'

export const db = drizzle(inject('databaseUrl'))
export const cipher = createFieldCipher({
  current: 'v1',
  keys: { v1: Buffer.alloc(32, 9) },
})

/** Seeded by migration 0005. */
export const A10_ID = '019b0000-0000-7000-8000-000000000a10'
/** Mid-morning Sofia time, a day before the default stay's arrival. */
export const NOW = new Date('2027-01-09T09:00:00Z')
export const UNKNOWN_ID = '01a00000-0000-7000-8000-000000000000'

// Made-up people only. The ЕГН passes its checksum (8503070004).
export const BG_LEAD = {
  firstName: 'Иван',
  middleName: 'Петров',
  lastName: 'Иванов',
  birthDate: '1985-03-07',
  sex: 'M',
  citizenship: 'BG',
  egn: '8503070004',
  documentType: 'ICA',
  documentNumber: 'AA1234567',
  documentCountry: 'BG',
  documentIssuedOn: '2020-05-01',
} as const
export const DE_ADULT = {
  firstName: 'Zoë',
  lastName: 'Brandtner',
  birthDate: '1990-11-30',
  sex: 'F',
  citizenship: 'DE',
  documentType: 'PAS',
  documentNumber: 'C01X00T47',
  documentCountry: 'DE',
  documentIssuedOn: '2019-02-14',
} as const
/** Eight years old on arrival, no document (allowed under 18). */
export const DE_CHILD = {
  firstName: 'Lukas',
  lastName: 'Brandtner',
  birthDate: '2018-06-01',
  sex: 'M',
  citizenship: 'DE',
} as const
/** Kosovo (decision 109): group `other`, so no date of issue is needed. */
export const XK_ADULT = {
  firstName: 'Arben',
  lastName: 'Krasniqi',
  birthDate: '1979-04-21',
  sex: 'M',
  citizenship: 'XK',
  documentType: 'PAS',
  documentNumber: 'P01234567',
  documentCountry: 'XK',
} as const

/** Every distinctive personal value above: none may show up in a stored row, a log line or an error. */
export const PERSONAL_VALUES: readonly string[] = [
  'Иван',
  'Петров',
  'Иванов',
  '1985-03-07',
  '8503070004',
  'AA1234567',
  '2020-05-01',
  'Zoë',
  'Brandtner',
  'C01X00T47',
  'Lukas',
  'Arben',
  'Krasniqi',
  'P01234567',
  'Мария Тестова',
]

export async function resetTables(): Promise<void> {
  await resetDatabase(db)
}

let bookingId = 82_000_000

export interface StayOver {
  readonly status?: 'confirmed' | 'pending' | 'cancelled'
  readonly arrivalOn?: string
  readonly departureOn?: string
  readonly cancelledAt?: Date | null
  readonly noShowAt?: Date | null
  readonly leadName?: string | null
  readonly numAdult?: number
  readonly numChild?: number
}

export async function insertStay(over: StayOver = {}): Promise<string> {
  const id = newId()
  bookingId += 1
  const status = over.status ?? 'confirmed'
  const leadName = over.leadName === undefined ? 'Мария Тестова' : over.leadName
  const leadNameEnc =
    leadName === null
      ? null
      : cipher.encrypt(
          { table: 'stay', column: 'lead_name_enc', rowId: id },
          leadName,
        )
  await db.execute(sql`
    insert into stay (id, beds24_booking_id, beds24_room_id, apartment_id, status, beds24_status, channel,
      arrival_on, departure_on, num_adult, num_child, lead_name_enc, cancelled_at, no_show_at, no_show_by,
      beds24_modified_at, last_synced_at)
    values (${id}, ${bookingId}, 761494, ${A10_ID}, ${status},
      ${status === 'cancelled' ? 'cancelled' : 'confirmed'}, 'airbnb',
      ${over.arrivalOn ?? '2027-01-10'}, ${over.departureOn ?? '2027-01-12'},
      ${over.numAdult ?? 2}, ${over.numChild ?? 0}, ${leadNameEnc},
      ${over.cancelledAt?.toISOString() ?? null}, ${over.noShowAt?.toISOString() ?? null},
      ${over.noShowAt ? 'owner' : null}, now(), now())`)
  return id
}

export async function rawRows(
  query: ReturnType<typeof sql>,
): Promise<ReadonlyArray<Readonly<Record<string, unknown>>>> {
  return (await db.execute(query)).rows
}

export async function guestRows(
  stayId: string,
): Promise<ReadonlyArray<Readonly<Record<string, unknown>>>> {
  return rawRows(
    sql`select * from guest where stay_id = ${stayId} order by position`,
  )
}

export async function stayRow(
  stayId: string,
): Promise<Readonly<Record<string, unknown>> | undefined> {
  return (await rawRows(sql`select * from stay where id = ${stayId}`)).at(0)
}

export async function checkInRow(
  stayId: string,
): Promise<Readonly<Record<string, unknown>> | undefined> {
  return (
    await rawRows(sql`select * from check_in where stay_id = ${stayId}`)
  ).at(0)
}

export async function auditRows(): Promise<
  ReadonlyArray<{
    readonly actor: string
    readonly action: string
    readonly subjectType: string
    readonly subjectId: string
    readonly details: unknown
  }>
> {
  const rows = await rawRows(
    sql`select actor, action, subject_type, subject_id, details from audit_log order by at, id`,
  )
  return rows.map((row) => ({
    actor: String(row.actor),
    action: String(row.action),
    subjectType: String(row.subject_type),
    subjectId: String(row.subject_id),
    details: row.details,
  }))
}

/**
 * The batch an exported or submitted registration row must belong to (a database rule): a new batch row for those two
 * statuses, null for every other one.
 */
export async function batchFor(status: string): Promise<string | null> {
  if (status !== 'exported' && status !== 'submitted') return null
  const batchId = newId()
  await db.execute(sql`
    insert into registration_batch (id, apartment_id, place_uin, row_count)
    values (${batchId}, ${A10_ID}, '123456', 1)`)
  return batchId
}

/** A registration row for a guest, with a row hash, in the given status. */
export async function insertRegistration(
  stayId: string,
  guestId: string,
  status: 'pending' | 'exported' | 'submitted' | 'done_in_portal' | 'void',
): Promise<string> {
  const id = newId()
  const batchId = await batchFor(status)
  await db.execute(sql`
    insert into registration (id, stay_id, guest_id, apartment_id, place_uin, register_uin, action, status, batch_id, row_hash)
    values (${id}, ${stayId}, ${guestId}, ${A10_ID}, '123456', ${newId()}, 'NEW', ${status}, ${batchId}, ${'h'.repeat(64)})`)
  return id
}

export const daysAfter = (from: Date, days: number): Date =>
  new Date(from.getTime() + days * 86_400_000)

/** Fails the test when any personal value appears in `text`. */
export function personalValuesIn(text: string): readonly string[] {
  return PERSONAL_VALUES.filter((value) => text.includes(value))
}

/** Everything written to stdout and stderr while `run` runs (printed nowhere). */
export async function captureLogs(run: () => Promise<void>): Promise<string> {
  const out = vi.spyOn(process.stdout, 'write').mockReturnValue(true)
  const errOut = vi.spyOn(process.stderr, 'write').mockReturnValue(true)
  try {
    await run()
    return [...out.mock.calls, ...errOut.mock.calls]
      .map(([chunk]) => String(chunk))
      .join('')
  } finally {
    out.mockRestore()
    errOut.mockRestore()
  }
}

/** The lock wait the busy tests use where production waits LOCK_WAIT_MS (5 s). */
export const SHORT_LOCK_WAIT_MS = 200

/** Holds the stay's check-in lock in its own transaction until `release` (another write of that stay in flight). */
export async function holdCheckInLock(
  stayId: string,
): Promise<{ readonly release: () => Promise<void> }> {
  let release: () => void = () => undefined
  let held: () => void = () => undefined
  const isHeld = new Promise<void>((resolve) => {
    held = resolve
  })
  const holder = db.transaction(async (tx) => {
    await lockStayCheckIn(tx, stayId)
    held()
    await new Promise<void>((resolve) => {
      release = resolve
    })
  })
  await isHeld
  return {
    release: async () => {
      release()
      await holder
    },
  }
}
