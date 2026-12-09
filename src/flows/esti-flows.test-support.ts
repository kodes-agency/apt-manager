// Test support for the ЕСТИ flow database tests (*.db.test.ts in this folder): stays written with plain SQL (the
// flows folder may not reach module schemas), guests through the check-in repo, deps, and a log capture for the "no
// personal value in logs" checks. Made-up people only. Test support only; nothing in the app imports this file.
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { inject, vi } from 'vitest'
import { resetDatabase } from '#/platform/db/reset-database.test-support'
import { createEstiCsvChannel } from '#/integrations/esti-csv'
import {
  addGuest,
  getOrCreateCheckIn,
  updateGuest,
} from '#/modules/check-in/index.server'
import type { Identity } from '#/modules/check-in'
import { listStayRegistrations } from '#/modules/registration/index.server'
import type { RegistrationRecord } from '#/modules/registration/index.server'
import type { StayTimeSettings } from '#/modules/stays'
import { createFieldCipher } from '#/platform/crypto/field-encryption'
import { newId } from '#/shared/ids'
import type { ExportEstiDeps } from './export-esti'
import {
  lockRegistrations,
  settleStays,
  stayIdsToPlan,
} from './plan-registrations'
import type { RegistrationPlanDeps, SettledStay } from './plan-registrations'
import type { StayWindow } from '#/modules/stays/index.server'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'

export const db = drizzle(inject('databaseUrl'))
export const cipher = createFieldCipher({
  current: 'v1',
  keys: { v1: Buffer.alloc(32, 7) },
})
export const HASH_KEY = new Uint8Array(32).fill(9)

/** Seeded by migration 0005. */
export const A10_ID = '019b0000-0000-7000-8000-000000000a10'
export const A11_ID = '019b0000-0000-7000-8000-000000000a11'
export const A10_PLACE = 'СФ-3РФ-1Ц9-А0'
export const A11_PLACE = 'СФ-3РШ-1Ц9-А0'

export const TIMES: StayTimeSettings = {
  checkInTime: '15:00',
  checkOutTime: '11:00',
}

/** The evening of the arrival day 2027-01-10 (20:00 Sofia). */
export const ARRIVAL_EVENING = new Date('2027-01-10T18:00:00Z')
export const NEXT_EVENING = new Date('2027-01-11T18:00:00Z')

export const IVAN: Identity = {
  firstName: 'Иван',
  middleName: 'Петров',
  lastName: 'Тестов',
  birthDate: '1985-03-07',
  sex: 'M',
  citizenship: 'BG',
  egn: '8503070001',
  documentType: 'ICA',
  documentNumber: '987654321',
  documentCountry: 'BG',
  documentIssuedOn: '2020-05-01',
}

export const ANNA: Identity = {
  firstName: 'Annegret',
  lastName: 'Probefrau',
  birthDate: '1990-11-30',
  sex: 'F',
  citizenship: 'DE',
  documentType: 'PAS',
  documentNumber: 'C01X99Q47',
  documentCountry: 'DE',
  documentIssuedOn: '2021-02-03',
}

export const LUCA: Identity = {
  firstName: 'Lucrezio',
  lastName: 'Esempiano',
  birthDate: '1979-06-15',
  sex: 'M',
  citizenship: 'IT',
  documentType: 'PAS',
  documentNumber: 'YA7654321',
  documentCountry: 'IT',
  documentIssuedOn: '2019-09-09',
}

/** Every personal value of the test people: none may appear in a log line or an error. */
export const PERSONAL_VALUES: readonly string[] = [IVAN, ANNA, LUCA].flatMap(
  (identity) =>
    [
      identity.firstName,
      identity.middleName,
      identity.lastName,
      identity.birthDate,
      identity.egn,
      identity.documentNumber,
    ].filter((v): v is string => v !== undefined),
)

export async function resetTables(): Promise<void> {
  await resetDatabase(db)
  await db.execute(
    sql`update apartment set esti_avg_night_price = 120.00, esti_place_uin = ${A10_PLACE}, floor = 3 where id = ${A10_ID}`,
  )
  await db.execute(
    sql`update apartment set esti_avg_night_price = 110.00, esti_place_uin = ${A11_PLACE}, floor = 3 where id = ${A11_ID}`,
  )
}

let bookingId = 82_000_000

export interface StayOver {
  readonly apartmentId?: string | null
  readonly arrivalOn?: string
  readonly departureOn?: string
}

export async function insertStay(over: StayOver = {}): Promise<string> {
  const id = newId()
  bookingId += 1
  const apartmentId = over.apartmentId === undefined ? A10_ID : over.apartmentId
  await db.execute(sql`
    insert into stay (id, beds24_booking_id, beds24_room_id, apartment_id, status, beds24_status, channel,
      arrival_on, departure_on, times_overridden, beds24_modified_at, last_synced_at)
    values (${id}, ${bookingId}, 761494, ${apartmentId}, 'confirmed', 'confirmed', 'airbnb',
      ${over.arrivalOn ?? '2027-01-10'}, ${over.departureOn ?? '2027-01-12'}, false, now(), now())`)
  return id
}

export async function setStay(
  id: string,
  change: {
    readonly departureOn?: string
    readonly cancelled?: boolean
    readonly apartmentId?: string | null
    readonly priceOverride?: string | null
  },
): Promise<void> {
  if (change.departureOn !== undefined)
    await db.execute(
      sql`update stay set departure_on = ${change.departureOn} where id = ${id}`,
    )
  if (change.cancelled === true)
    await db.execute(
      sql`update stay set status = 'cancelled', beds24_status = 'cancelled', cancelled_at = now() where id = ${id}`,
    )
  if (change.apartmentId !== undefined)
    await db.execute(
      sql`update stay set apartment_id = ${change.apartmentId} where id = ${id}`,
    )
  if (change.priceOverride !== undefined)
    await db.execute(
      sql`update stay set esti_price_override = ${change.priceOverride} where id = ${id}`,
    )
}

export async function setApartment(
  id: string,
  change: { readonly price?: string | null; readonly placeUin?: string | null },
): Promise<void> {
  if (change.price !== undefined)
    await db.execute(
      sql`update apartment set esti_avg_night_price = ${change.price} where id = ${id}`,
    )
  if (change.placeUin !== undefined)
    await db.execute(
      sql`update apartment set esti_place_uin = ${change.placeUin} where id = ${id}`,
    )
}

/** A confirmed guest of the stay (own dates for a guest added later). */
export async function addConfirmedGuest(
  stayId: string,
  identity: Identity,
  own: { readonly arrivalOn?: string; readonly departureOn?: string } = {},
): Promise<string> {
  const checkIn = await getOrCreateCheckIn(db, stayId, { locale: 'en' })
  const added = await addGuest(db, cipher, checkIn, {
    isLead: false,
    entryMethod: 'typed',
    identity,
    arrivalOn: own.arrivalOn ?? null,
    departureOn: own.departureOn ?? null,
  })
  await updateGuest(
    db,
    cipher,
    { stayId, guestId: added.id },
    { status: 'confirmed' },
  )
  return added.id
}

export function planDepsAt(
  now: Date,
  stayTimes: StayTimeSettings = TIMES,
): RegistrationPlanDeps {
  return { db, cipher, hashKey: HASH_KEY, now: () => now, stayTimes }
}

/** A settled stay as the tests read it: the pending rows ready for a file are given by id. */
export interface SettledView extends Omit<SettledStay, 'exportable'> {
  readonly exportableIds: readonly string[]
}

export interface SettleSummary {
  readonly stays: readonly SettledView[]
  readonly added: number
  readonly voided: number
}

/**
 * Plans one stay, or a window of stays, the way the export and the batch actions do: inside a transaction that holds
 * the registration lock, through the same `settleStays` and `stayIdsToPlan` they call. Returns what changed, with the
 * stay's blockers. Not the app's code: the app has no entry point of its own for planning alone.
 */
export async function settleRegistrations(
  target: { readonly stayId: string } | { readonly window: StayWindow },
  deps: RegistrationPlanDeps,
): Promise<Result<SettleSummary, 'stay_not_found' | 'invalid_window'>> {
  return deps.db.transaction(async (tx) => {
    await lockRegistrations(tx)
    const ids =
      'stayId' in target
        ? ok([target.stayId])
        : await stayIdsToPlan(tx, deps.cipher, target.window)
    if (!ids.ok) return ids
    const settled = await settleStays(tx, deps, ids.value)
    if ('stayId' in target && settled.length === 0) return err('stay_not_found')
    return ok({
      stays: settled.map(({ exportable, ...rest }) => ({
        ...rest,
        exportableIds: exportable.map((row) => row.registrationId),
      })),
      added: settled.reduce((sum, stay) => sum + stay.added, 0),
      voided: settled.reduce((sum, stay) => sum + stay.voided, 0),
    })
  })
}

export function exportDepsAt(
  now: Date,
  over: Partial<ExportEstiDeps> = {},
): ExportEstiDeps {
  return {
    ...planDepsAt(now),
    channel: createEstiCsvChannel(),
    correctionsInCsv: false,
    ...over,
  }
}

export function rowsOf(stayId: string): Promise<readonly RegistrationRecord[]> {
  return listStayRegistrations(db, stayId)
}

export async function countRows(
  table: 'registration' | 'registration_batch',
): Promise<number> {
  const result = await db.execute(
    table === 'registration'
      ? sql`select count(*)::int as n from registration`
      : sql`select count(*)::int as n from registration_batch`,
  )
  return Number(result.rows.at(0)?.n)
}

export async function auditActions(): Promise<readonly string[]> {
  const result = await db.execute(
    sql`select action from audit_log order by at, id`,
  )
  return result.rows.map((row) => String(row.action))
}

/** The CSV data lines (header and BOM dropped). */
export function dataLines(body: string): readonly string[] {
  return body
    .replace(/^\uFEFF/, '')
    .split('\r\n')
    .slice(1)
}

/** Everything written to stdout and stderr while `run` runs (still printed nowhere). */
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
