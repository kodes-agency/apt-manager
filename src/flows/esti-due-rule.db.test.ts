// The due rule in TypeScript and in SQL, on the same registration rows: the stays list reads the
// SQL form, the ЕСТИ page, the export and the stay page the TypeScript form, and they must never disagree.
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { listStayRegistrations } from '#/modules/registration/index.server'
import {
  A10_ID,
  addConfirmedGuest,
  db,
  IVAN,
  insertStay,
  resetTables,
} from './esti-flows.test-support'
import { isRowDueForExport, rowDueForExportSql } from './esti-due-rule'

beforeEach(resetTables)
afterAll(async () => {
  // Leave nothing behind for the next file.
  await resetTables()
  await db.$client.end()
})

const TODAY = '2027-01-10'

interface Case {
  readonly label: string
  readonly action: 'NEW' | 'UPD' | 'DEL'
  /** The arrival day on the row; the other five snapshot columns are filled unless `partial`. */
  readonly arrivalOn: string | null
  readonly partial?: boolean
}

const CASES: readonly Case[] = [
  { label: 'NEW before arrival', action: 'NEW', arrivalOn: '2027-01-12' },
  { label: 'NEW on arrival day', action: 'NEW', arrivalOn: TODAY },
  { label: 'NEW after arrival', action: 'NEW', arrivalOn: '2027-01-08' },
  { label: 'UPD before arrival', action: 'UPD', arrivalOn: '2027-01-12' },
  { label: 'DEL before arrival', action: 'DEL', arrivalOn: '2027-01-12' },
  { label: 'NEW without snapshot', action: 'NEW', arrivalOn: null },
  {
    label: 'NEW with an arrival but a partial snapshot',
    action: 'NEW',
    arrivalOn: '2027-01-12',
    partial: true,
  },
]

describe('isRowDueForExport and rowDueForExportSql', () => {
  test.each(CASES)('agree for $label', async (c) => {
    const stayId = await insertStay()
    const guestId = await addConfirmedGuest(stayId, IVAN)
    const id = crypto.randomUUID()
    const full = c.arrivalOn !== null && c.partial !== true
    await db.execute(sql`
      insert into registration (id, stay_id, guest_id, apartment_id, place_uin, register_uin, action, status, row_hash,
        arrival_on, departure_on, check_in_at, check_out_at, room, avg_night_price)
      values (${id}, ${stayId}, ${guestId}, ${A10_ID}, '123456', ${crypto.randomUUID()}, ${c.action}, 'pending',
        ${'h'.repeat(64)}, ${c.arrivalOn},
        ${full ? '2027-01-14' : null}, ${full ? '2027-01-12T13:00:00Z' : null},
        ${full ? '2027-01-14T09:00:00Z' : null}, ${full ? 'A10' : null}, ${full ? '120.00' : null})`)

    const record = (await listStayRegistrations(db, stayId)).find(
      (r) => r.id === id,
    )
    const viaSql = (
      await db.execute(
        sql`select ${rowDueForExportSql(TODAY)} as due from registration r where r.id = ${id}`,
      )
    ).rows[0]?.due

    if (record === undefined) throw new Error('row missing')
    expect(viaSql).toBe(isRowDueForExport(record, TODAY))
  })
})
