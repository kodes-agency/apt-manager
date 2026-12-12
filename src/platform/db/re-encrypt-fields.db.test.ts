// Re-encryption after a key rotation against a real Postgres: values written under v1 read back, and name v2 after a
// run with v2 current (so v1 is no longer needed to read them); old plaintext problem texts move into their encrypted
// columns; a second run changes nothing; small batches reach every row; a value that cannot be read is counted and
// left alone; and the list of encrypted columns matches the database.
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, beforeEach, describe, expect, inject, test } from 'vitest'
import { createFieldCipher } from '#/platform/crypto/field-encryption'
import type { FieldLocation } from '#/platform/crypto/field-encryption'
import { newId } from '#/shared/ids'
import { insertStay as insertStayRow } from '../../../test/support/insert-stay'
import { ENCRYPTED_FIELDS, reEncryptFields } from './re-encrypt-fields'
import type { ReEncryptReport } from './re-encrypt-fields'
import { resetDatabase } from './reset-database.test-support'

const db = drizzle(inject('databaseUrl'))
/** Seeded by migration 0005. */

const V1_KEY = Buffer.alloc(32, 9)
const V2_KEY = Buffer.alloc(32, 7)
const rotated = createFieldCipher({
  current: 'v2',
  keys: { v1: V1_KEY, v2: V2_KEY },
})
const v1Cipher = createFieldCipher({ current: 'v1', keys: { v1: V1_KEY } })
/** Reads v2 values only: what is left once v1 is retired. */
const v2Only = createFieldCipher({ current: 'v2', keys: { v2: V2_KEY } })

const LEAD_NAME = 'Мария Тестова'
const STATE_KEY = 'test.re_encrypt'
const STATE_VALUE = '{"token":"made-up-token"}'
const OLD_TEXT = 'Old plain text about the boiler'
const OLD_NOTE = 'Old plain note'

const leadNameAt = (rowId: string): FieldLocation => ({
  table: 'stay',
  column: 'lead_name_enc',
  rowId,
})
const stateAt: FieldLocation = {
  table: 'integration_state',
  column: 'value_enc',
  rowId: STATE_KEY,
}

const problemAt = (column: string, rowId: string): FieldLocation => ({
  table: 'problem_report',
  column,
  rowId,
})

/** A stay with its lead name encrypted under v1, or none. */
async function insertStay(
  over: { readonly leadName?: string | null } = {},
): Promise<string> {
  const id = newId()
  const name = over.leadName === undefined ? LEAD_NAME : over.leadName
  const leadNameEnc =
    name === null ? null : v1Cipher.encrypt(leadNameAt(id), name)
  await insertStayRow(db, { id, leadNameEnc })
  return id
}

async function rawRows(
  query: ReturnType<typeof sql>,
): Promise<ReadonlyArray<Readonly<Record<string, unknown>>>> {
  return (await db.execute(query)).rows
}

async function insertState(value: string): Promise<void> {
  await db.execute(sql`
    insert into integration_state (key, value_enc) values (${STATE_KEY}, ${value})`)
}

async function insertPlainReport(stayId: string): Promise<string> {
  const id = newId()
  await db.execute(sql`
    insert into problem_report (id, stay_id, client_id, category, message, status, owner_note)
    values (${id}, ${stayId}, ${crypto.randomUUID()}, 'wifi', ${OLD_TEXT}, 'resolved', ${OLD_NOTE})`)
  return id
}

async function stored(
  query: ReturnType<typeof sql>,
): Promise<Readonly<Record<string, unknown>>> {
  const row = (await rawRows(query)).at(0)
  if (row === undefined) throw new Error('no row')
  return row
}

const run = (batchSize?: number): Promise<ReEncryptReport> =>
  reEncryptFields({ db, cipher: rotated, currentKeyId: 'v2', batchSize })

const rewrittenOf = (report: ReEncryptReport, field: string) =>
  report.fields.find((f) => f.field === field)?.rewritten

beforeEach(async () => {
  await resetDatabase(db)
})

afterAll(async () => {
  await resetDatabase(db)
  await db.$client.end()
})

describe('reEncryptFields', () => {
  test('values written under v1 read back, and name v2 after the run', async () => {
    const stayId = await insertStay({ leadName: LEAD_NAME })
    await insertState(v1Cipher.encrypt(stateAt, STATE_VALUE))
    const reportId = await insertPlainReport(stayId)
    // Before: v1 values, readable with v1 only.
    const before = await stored(
      sql`select lead_name_enc from stay where id = ${stayId}`,
    )
    expect(String(before.lead_name_enc)).toMatch(/^v1\./)
    expect(
      rotated.decrypt(leadNameAt(stayId), String(before.lead_name_enc)),
    ).toBe(LEAD_NAME)

    const report = await run()

    expect(report.plaintextMoved).toBe(1)
    expect(rewrittenOf(report, 'stay.lead_name_enc')).toBe(1)
    expect(rewrittenOf(report, 'integration_state.value_enc')).toBe(1)
    expect(report.fields.every((f) => f.unreadable === 0)).toBe(true)
    expect(report.valuesByKey).toEqual({ v2: 4 })
    expect(report.plaintextLeft).toBe(0)

    const stay = await stored(
      sql`select lead_name_enc from stay where id = ${stayId}`,
    )
    expect(String(stay.lead_name_enc)).toMatch(/^v2\./)
    expect(v2Only.decrypt(leadNameAt(stayId), String(stay.lead_name_enc))).toBe(
      LEAD_NAME,
    )
    const state = await stored(
      sql`select value_enc from integration_state where key = ${STATE_KEY}`,
    )
    expect(v2Only.decrypt(stateAt, String(state.value_enc))).toBe(STATE_VALUE)

    const problem = await stored(sql`
      select message, message_enc, owner_note, owner_note_enc from problem_report where id = ${reportId}`)
    expect(problem).toMatchObject({ message: null, owner_note: null })
    expect(JSON.stringify(problem)).not.toContain('boiler')
    expect(
      v2Only.decrypt(
        problemAt('message_enc', reportId),
        String(problem.message_enc),
      ),
    ).toBe(OLD_TEXT)
    expect(
      v2Only.decrypt(
        problemAt('owner_note_enc', reportId),
        String(problem.owner_note_enc),
      ),
    ).toBe(OLD_NOTE)
  })

  test('a second run rewrites nothing and changes no value', async () => {
    const stayId = await insertStay({ leadName: LEAD_NAME })
    await insertPlainReport(stayId)
    await run()
    const after = await stored(
      sql`select lead_name_enc from stay where id = ${stayId}`,
    )
    const again = await run()
    expect(again.plaintextMoved).toBe(0)
    expect(again.fields.every((f) => f.rewritten === 0)).toBe(true)
    expect(
      await stored(sql`select lead_name_enc from stay where id = ${stayId}`),
    ).toEqual(after)
  })

  test('batches of one still reach every row', async () => {
    const stays = await Promise.all([1, 2, 3].map(() => insertStay()))
    for (const stayId of stays) await insertPlainReport(stayId)
    const report = await run(1)
    expect(report.plaintextMoved).toBe(3)
    expect(rewrittenOf(report, 'stay.lead_name_enc')).toBe(3)
    expect(report.valuesByKey).toEqual({ v2: 9 })
  })

  test('a stored value that is not ciphertext is counted as malformed, never by its own text', async () => {
    const stayId = await insertStay({ leadName: LEAD_NAME })
    const notCiphertext = 'v1Made Up Guest 1.5'
    await db.execute(
      sql`update stay set lead_name_enc = ${notCiphertext} where id = ${stayId}`,
    )

    const report = await run()

    expect(report.valuesByKey).toEqual({ malformed: 1 })
    expect(JSON.stringify(report)).not.toContain('Made Up')
  })

  test('a value that cannot be read is counted and left as it is, and the rest go on', async () => {
    const good = await insertStay({ leadName: LEAD_NAME })
    const moved = await insertStay({ leadName: null })
    // A value copied from another row fails to decrypt (the row id is bound into it).
    const copied = v1Cipher.encrypt(leadNameAt(good), LEAD_NAME)
    await db.execute(
      sql`update stay set lead_name_enc = ${copied} where id = ${moved}`,
    )
    const report = await run()
    expect(report.fields.find((f) => f.field === 'stay.lead_name_enc')).toEqual(
      { field: 'stay.lead_name_enc', rewritten: 1, unreadable: 1 },
    )
    expect(report.valuesByKey).toEqual({ v1: 1, v2: 1 })
    expect(
      await stored(sql`select lead_name_enc from stay where id = ${moved}`),
    ).toEqual({ lead_name_enc: copied })
  })

  test('the list holds every encrypted column of the database', async () => {
    const rows = await rawRows(sql`
      select table_name, column_name from information_schema.columns
      where table_schema = 'public' and column_name like '%\\_enc'
      order by table_name, column_name`)
    expect(
      rows.map((r) => `${String(r.table_name)}.${String(r.column_name)}`),
    ).toEqual(ENCRYPTED_FIELDS.map((f) => `${f.table}.${f.column}`))
  })
})
