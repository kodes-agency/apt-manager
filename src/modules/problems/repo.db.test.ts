// The problem report repo against a real Postgres: create and the client-id replay, the daily count, the lists,
// resolve with a note, and the two ways the text goes (the retention purge and "Erase guest data now").
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, beforeEach, describe, expect, inject, test } from 'vitest'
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

const db = drizzle(inject('databaseUrl'))
/** Seeded by migration 0005. */
const A10_ID = '019b0000-0000-7000-8000-000000000a10'
const T0 = new Date('2027-01-11T09:00:00Z')
const minutesAfter = (minutes: number): Date =>
  new Date(T0.getTime() + minutes * 60_000)
let bookingId = 84_100_000

async function insertStay(departureOn = '2027-01-12'): Promise<string> {
  const id = newId()
  bookingId += 1
  await db.execute(sql`
    insert into stay (id, beds24_booking_id, beds24_room_id, apartment_id, status, beds24_status, channel,
      arrival_on, departure_on, beds24_modified_at, last_synced_at)
    values (${id}, ${bookingId}, 761494, ${A10_ID}, 'confirmed', 'confirmed', 'airbnb',
      '2027-01-10', ${departureOn}, now(), now())`)
  return id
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
  await db.execute(sql`truncate problem_report, stay cascade`)
})

afterAll(async () => {
  await db.execute(sql`truncate problem_report, stay cascade`)
  await db.$client.end()
})

describe('createProblemReport', () => {
  test('creates an open report with its text', async () => {
    const stayId = await insertStay()
    const made = await createProblemReport(db, draft(stayId))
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
    const first = await createProblemReport(db, draft(stayId))
    const replay = await createProblemReport(
      db,
      draft(stayId, { clientId: first.report.clientId, message: 'other' }),
    )
    expect(replay).toEqual({ kind: 'existing', report: first.report })
    expect(await listStayReports(db, stayId)).toHaveLength(1)
  })

  test('two replays at once still make one row', async () => {
    const stayId = await insertStay()
    const clientId = crypto.randomUUID()
    const outcomes = await Promise.all(
      [1, 2, 3].map(() => createProblemReport(db, draft(stayId, { clientId }))),
    )
    expect(outcomes.filter((o) => o.kind === 'created')).toHaveLength(1)
    expect(new Set(outcomes.map((o) => o.report.id)).size).toBe(1)
  })
})

describe('counts and lists', () => {
  test('counts a stay’s reports since an instant, and open ones overall and per stay', async () => {
    const stayId = await insertStay()
    const other = await insertStay()
    await createProblemReport(db, draft(stayId, { at: minutesAfter(-60) }))
    const late = await createProblemReport(db, draft(stayId))
    await createProblemReport(db, draft(other))
    expect(await countStayReportsSince(db, stayId, minutesAfter(-30))).toBe(1)
    expect(await countStayReportsSince(db, stayId, minutesAfter(-120))).toBe(2)
    await resolveProblemReport(db, {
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
      draft(stayId, { at: minutesAfter(-5) }),
    )
    const newer = await createProblemReport(db, draft(stayId))
    await createProblemReport(db, draft(other))
    expect((await listStayReports(db, stayId)).map((r) => r.id)).toEqual([
      newer.report.id,
      older.report.id,
    ])
  })
})

describe('resolveProblemReport', () => {
  test('resolves an open report once, with the note', async () => {
    const stayId = await insertStay()
    const { report } = await createProblemReport(db, draft(stayId))
    const resolved = await resolveProblemReport(db, {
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
      await resolveProblemReport(db, {
        id: report.id,
        ownerNote: null,
        at: minutesAfter(31),
      }),
    ).toBeNull()
  })

  test('keeps no note on a report whose text is already purged', async () => {
    const stayId = await insertStay()
    const { report } = await createProblemReport(db, draft(stayId))
    await eraseStayReportTexts(db, stayId, T0)
    const resolved = await resolveProblemReport(db, {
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
    const old = await createProblemReport(db, draft(gone))
    await resolveProblemReport(db, {
      id: old.report.id,
      ownerNote: 'Fixed',
      at: T0,
    })
    const current = await createProblemReport(db, draft(staying))
    const input = { departedOnOrBefore: '2027-01-12', at: minutesAfter(1) }
    expect(await purgeReportTextsDepartedBy(db, input)).toBe(1)
    expect(await purgeReportTextsDepartedBy(db, input)).toBe(0)
    expect(await getProblemReport(db, old.report.id)).toMatchObject({
      message: null,
      ownerNote: null,
      purgedAt: minutesAfter(1),
      status: 'resolved',
      category: 'water',
    })
    expect((await getProblemReport(db, current.report.id))?.message).toBe(
      'No hot water in the shower',
    )
  })

  test('erasing clears only that stay’s texts', async () => {
    const stayId = await insertStay()
    const other = await insertStay()
    await createProblemReport(db, draft(stayId))
    await createProblemReport(db, draft(stayId))
    const kept = await createProblemReport(db, draft(other))
    expect(await eraseStayReportTexts(db, stayId, T0)).toBe(2)
    expect(await eraseStayReportTexts(db, stayId, T0)).toBe(0)
    expect((await listStayReports(db, stayId)).map((r) => r.message)).toEqual([
      null,
      null,
    ])
    expect((await getProblemReport(db, kept.report.id))?.message).not.toBeNull()
  })
})
