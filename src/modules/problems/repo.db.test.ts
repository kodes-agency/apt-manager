// The problem report repo against a real Postgres: create and the client-id replay, the daily count, the lists,
// resolve with a note, the two ways the text goes (the retention purge and "Erase guest data now"), and that the text
// and the note are stored encrypted while a report written before that still reads.
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, beforeEach, describe, expect, inject, test } from 'vitest'
import { createFieldCipher } from '#/platform/crypto/field-encryption'
import { resetDatabase } from '#/platform/db/reset-database.test-support'
import { newId } from '#/shared/ids'
import {
  countOpenReports,
  countOpenStayReports,
  countStayReportsSince,
  createProblemReport,
  eraseStayReportTexts,
  getProblemReport,
  listStayReports,
  purgeReportTextsDepartedBy,
  resolveProblemReport,
} from './repo'
import type { NewProblemReport } from './repo'
import { insertStay as insertStayRow } from '../../../test/support/insert-stay'

const db = drizzle(inject('databaseUrl'))
const cipher = createFieldCipher({
  current: 'v1',
  keys: { v1: new Uint8Array(32).fill(5) },
})
/** Seeded by migration 0005. */
const A10_ID = '019b0000-0000-7000-8000-000000000a10'
const T0 = new Date('2027-01-11T09:00:00Z')
const minutesAfter = (minutes: number): Date =>
  new Date(T0.getTime() + minutes * 60_000)

async function insertStay(departureOn = '2027-01-12'): Promise<string> {
  return (await insertStayRow(db, { departureOn })).id
}

function draft(
  stayId: string,
  over: Partial<NewProblemReport> = {},
): NewProblemReport {
  return {
    id: newId(),
    stayId,
    apartmentId: A10_ID,
    clientId: crypto.randomUUID(),
    category: 'water',
    message: 'No hot water in the shower',
    at: T0,
    ...over,
  }
}

beforeEach(async () => {
  await resetDatabase(db)
})

afterAll(async () => {
  await resetDatabase(db)
  await db.$client.end()
})

describe('createProblemReport', () => {
  test('creates an open report with its text', async () => {
    const stayId = await insertStay()
    const made = await createProblemReport(db, cipher, draft(stayId))
    expect(made.kind).toBe('created')
    expect(made.report).toMatchObject({
      stayId,
      category: 'water',
      message: 'No hot water in the shower',
      status: 'open',
      resolvedAt: null,
      purgedAt: null,
    })
  })

  test('a replay with the same client id returns the first report and makes no second row', async () => {
    const stayId = await insertStay()
    const first = await createProblemReport(db, cipher, draft(stayId))
    const replay = await createProblemReport(
      db,
      cipher,
      draft(stayId, { clientId: first.report.clientId, message: 'other' }),
    )
    expect(replay).toEqual({ kind: 'existing', report: first.report })
    expect(await listStayReports(db, cipher, stayId)).toHaveLength(1)
  })

  test('two replays at once still make one row', async () => {
    const stayId = await insertStay()
    const clientId = crypto.randomUUID()
    const outcomes = await Promise.all(
      [1, 2, 3].map(() =>
        createProblemReport(db, cipher, draft(stayId, { clientId })),
      ),
    )
    expect(outcomes.filter((o) => o.kind === 'created')).toHaveLength(1)
    expect(new Set(outcomes.map((o) => o.report.id)).size).toBe(1)
  })
})

describe('counts and lists', () => {
  test('counts a stay’s reports since an instant, and open ones overall and per stay', async () => {
    const stayId = await insertStay()
    const other = await insertStay()
    await createProblemReport(
      db,
      cipher,
      draft(stayId, { at: minutesAfter(-60) }),
    )
    const late = await createProblemReport(db, cipher, draft(stayId))
    await createProblemReport(db, cipher, draft(other))
    expect(await countStayReportsSince(db, stayId, minutesAfter(-30))).toBe(1)
    expect(await countStayReportsSince(db, stayId, minutesAfter(-120))).toBe(2)
    await resolveProblemReport(db, cipher, {
      id: late.report.id,
      ownerNote: null,
      at: T0,
    })
    expect(await countOpenReports(db)).toBe(2)
    expect(await countOpenStayReports(db, stayId)).toBe(1)
  })

  test('lists one stay’s reports newest first, never another stay’s', async () => {
    const stayId = await insertStay()
    const other = await insertStay()
    const older = await createProblemReport(
      db,
      cipher,
      draft(stayId, { at: minutesAfter(-5) }),
    )
    const newer = await createProblemReport(db, cipher, draft(stayId))
    await createProblemReport(db, cipher, draft(other))
    expect(
      (await listStayReports(db, cipher, stayId)).map((r) => r.id),
    ).toEqual([newer.report.id, older.report.id])
  })
})

describe('resolveProblemReport', () => {
  test('resolves an open report once, with the note', async () => {
    const stayId = await insertStay()
    const { report } = await createProblemReport(db, cipher, draft(stayId))
    const resolved = await resolveProblemReport(db, cipher, {
      id: report.id,
      ownerNote: 'Boiler reset',
      at: minutesAfter(30),
    })
    expect(resolved).toMatchObject({
      status: 'resolved',
      ownerNote: 'Boiler reset',
      resolvedAt: minutesAfter(30),
    })
    expect(
      await resolveProblemReport(db, cipher, {
        id: report.id,
        ownerNote: null,
        at: minutesAfter(31),
      }),
    ).toBeNull()
  })

  test('keeps no note on a report whose text is already purged', async () => {
    const stayId = await insertStay()
    const { report } = await createProblemReport(db, cipher, draft(stayId))
    await eraseStayReportTexts(db, stayId, T0)
    const resolved = await resolveProblemReport(db, cipher, {
      id: report.id,
      ownerNote: 'Boiler reset',
      at: T0,
    })
    expect(resolved?.ownerNote).toBeNull()
  })
})

describe('clearing the text', () => {
  test('the purge clears text and note of stays that left on or before the day, once', async () => {
    const gone = await insertStay('2027-01-12')
    const staying = await insertStay('2027-01-14')
    const old = await createProblemReport(db, cipher, draft(gone))
    await resolveProblemReport(db, cipher, {
      id: old.report.id,
      ownerNote: 'Fixed',
      at: T0,
    })
    const current = await createProblemReport(db, cipher, draft(staying))
    const input = { departedOnOrBefore: '2027-01-12', at: minutesAfter(1) }
    expect(await purgeReportTextsDepartedBy(db, input)).toBe(1)
    expect(await purgeReportTextsDepartedBy(db, input)).toBe(0)
    expect(await getProblemReport(db, cipher, old.report.id)).toMatchObject({
      message: null,
      ownerNote: null,
      purgedAt: minutesAfter(1),
      status: 'resolved',
      category: 'water',
    })
    expect(
      (await getProblemReport(db, cipher, current.report.id))?.message,
    ).toBe('No hot water in the shower')
  })

  test('erasing clears only that stay’s texts', async () => {
    const stayId = await insertStay()
    const other = await insertStay()
    await createProblemReport(db, cipher, draft(stayId))
    await createProblemReport(db, cipher, draft(stayId))
    const kept = await createProblemReport(db, cipher, draft(other))
    expect(await eraseStayReportTexts(db, stayId, T0)).toBe(2)
    expect(await eraseStayReportTexts(db, stayId, T0)).toBe(0)
    expect(
      (await listStayReports(db, cipher, stayId)).map((r) => r.message),
    ).toEqual([null, null])
    expect(
      (await getProblemReport(db, cipher, kept.report.id))?.message,
    ).not.toBeNull()
  })
})

describe('the text at rest', () => {
  async function storedText(id: string) {
    const result = await db.execute(sql`
      select message, message_enc, owner_note, owner_note_enc from problem_report where id = ${id}`)
    return result.rows.at(0)
  }

  test('the message and the note are stored encrypted, never as plaintext', async () => {
    const stayId = await insertStay()
    const { report } = await createProblemReport(db, cipher, draft(stayId))
    await resolveProblemReport(db, cipher, {
      id: report.id,
      ownerNote: 'Boiler reset',
      at: T0,
    })
    const row = await storedText(report.id)
    expect(row?.message).toBeNull()
    expect(row?.owner_note).toBeNull()
    expect(String(row?.message_enc)).toMatch(/^v1\./)
    expect(String(row?.owner_note_enc)).toMatch(/^v1\./)
    expect(JSON.stringify(row)).not.toContain('hot water')
    expect(JSON.stringify(row)).not.toContain('Boiler')
    expect(await getProblemReport(db, cipher, report.id)).toMatchObject({
      message: 'No hot water in the shower',
      ownerNote: 'Boiler reset',
    })
  })

  test('a report written before encryption still reads its plaintext', async () => {
    const stayId = await insertStay()
    const id = newId()
    await db.execute(sql`
      insert into problem_report (id, stay_id, client_id, category, message, status, owner_note)
      values (${id}, ${stayId}, ${crypto.randomUUID()}, 'wifi', 'Old plain text', 'resolved', 'Old note')`)
    expect(await getProblemReport(db, cipher, id)).toMatchObject({
      message: 'Old plain text',
      ownerNote: 'Old note',
    })
  })

  test('an earlier server erasing only the plaintext also clears both encrypted fields', async () => {
    const stayId = await insertStay()
    const { report } = await createProblemReport(db, cipher, draft(stayId))
    await resolveProblemReport(db, cipher, {
      id: report.id,
      ownerNote: 'Done',
      at: T0,
    })
    await db.execute(
      sql`update problem_report set message = null, owner_note = null, purged_at = now() where id = ${report.id}`,
    )
    expect(await storedText(report.id)).toEqual({
      message: null,
      owner_note: null,
      message_enc: null,
      owner_note_enc: null,
    })
    expect(await getProblemReport(db, cipher, report.id)).toMatchObject({
      message: null,
      ownerNote: null,
    })
  })

  test('the purge clears the encrypted text and a plaintext one alike', async () => {
    const stayId = await insertStay('2027-01-12')
    const { report } = await createProblemReport(db, cipher, draft(stayId))
    const oldId = newId()
    await db.execute(sql`
      insert into problem_report (id, stay_id, client_id, category, message, status)
      values (${oldId}, ${stayId}, ${crypto.randomUUID()}, 'wifi', 'Old plain text', 'open')`)
    await purgeReportTextsDepartedBy(db, {
      departedOnOrBefore: '2027-01-12',
      at: T0,
    })
    for (const id of [report.id, oldId]) {
      expect(await storedText(id)).toEqual({
        message: null,
        message_enc: null,
        owner_note: null,
        owner_note_enc: null,
      })
    }
  })
})
