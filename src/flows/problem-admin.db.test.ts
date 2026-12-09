// The owner's side of problem reports against a real Postgres: the list (open first, no text), opening the text
// (audited as `problem_report_viewed`), resolving with a note (also resolves the report's alert; audited as
// `problem_resolved` without the note), and the alert resolved alone leaving the report open.
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { stayShortId } from '#/shared/ids'
import {
  auditRows,
  cipher,
  db,
  insertStay,
  rawRows,
  resetTables,
} from './check-in-flows.test-support'
import {
  listProblemsForAdmin,
  listStayProblemsForAdmin,
  readProblemText,
  resolveProblemByOwner,
} from './problem-admin'
import { reportProblem } from './report-problem'
import { resolveAlertByOwner } from './resolve-alert'

const ADMIN_ORIGIN = 'https://admin.example.test'
const T0 = new Date('2027-01-10T12:00:00Z')
const later = (minutes: number) => new Date(T0.getTime() + minutes * 60_000)

async function send(
  stayId: string,
  category = 'water',
  at = T0,
  message = 'Tap drips',
): Promise<string> {
  const outcome = await reportProblem(
    {
      stayId,
      held: false,
      report: { clientId: crypto.randomUUID(), category, message },
    },
    {
      db,
      cipher,
      now: () => at,
      adminOrigin: ADMIN_ORIGIN,
      linkFailureUrgentHours: 72,
    },
  )
  if (outcome.kind !== 'reported') throw new Error(outcome.kind)
  return outcome.report.id
}

const openAlertCount = async () =>
  Number(
    (
      await rawRows(
        sql`select count(*) as n from alert where kind = 'problem_report' and resolved_at is null`,
      )
    )[0]?.n,
  )

beforeEach(async () => {
  await resetTables()
  await db.execute(sql`truncate problem_report cascade`)
})
afterAll(async () => {
  await resetTables()
  await db.$client.end()
})

describe('listProblemsForAdmin', () => {
  test('open reports first (newest first), then resolved ones; with the stay’s facts and no text', async () => {
    const stayId = await insertStay()
    const first = await send(stayId, 'wifi', T0)
    const second = await send(stayId, 'water', later(5))
    const third = await send(stayId, 'other', later(10))
    await resolveProblemByOwner(db, cipher, {
      reportId: second,
      ownerNote: null,
      now: later(20),
    })
    const list = await listProblemsForAdmin(db)
    expect(list.map((p) => p.id)).toEqual([third, first, second])
    const bookingId = Number(
      (
        await rawRows(
          sql`select beds24_booking_id from stay where id = ${stayId}`,
        )
      )[0]?.beds24_booking_id,
    )
    expect(list[0]).toEqual({
      id: third,
      stayId,
      shortId: stayShortId(bookingId),
      apartmentCode: 'A10',
      arrivalOn: '2027-01-10',
      departureOn: '2027-01-12',
      category: 'other',
      status: 'open',
      createdAt: later(10).toISOString(),
      resolvedAt: null,
      textPurged: false,
    })
    expect(JSON.stringify(list)).not.toContain('Tap drips')
  })

  test('the stay page list holds that stay’s reports only', async () => {
    const stayId = await insertStay()
    const other = await insertStay()
    const mine = await send(stayId)
    await send(other)
    expect(
      (await listStayProblemsForAdmin(db, stayId)).map((p) => p.id),
    ).toEqual([mine])
  })
})

describe('readProblemText', () => {
  test('returns the text and writes one problem_report_viewed row with no details', async () => {
    const stayId = await insertStay()
    const id = await send(stayId)
    const read = await readProblemText(db, cipher, { reportId: id })
    expect(read).toEqual({
      ok: true,
      value: { message: 'Tap drips', ownerNote: null, purged: false },
    })
    const audit = (await auditRows()).filter(
      (r) => r.action === 'problem_report_viewed',
    )
    expect(audit).toEqual([
      {
        actor: 'owner',
        action: 'problem_report_viewed',
        subjectType: 'problem_report',
        subjectId: id,
        details: {},
      },
    ])
  })

  test('an unknown or malformed id is not found and writes nothing', async () => {
    expect(
      await readProblemText(db, cipher, {
        reportId: '01a00000-0000-7000-8000-000000000000',
      }),
    ).toEqual({ ok: false, error: 'not_found' })
    expect(await readProblemText(db, cipher, { reportId: 'nope' })).toEqual({
      ok: false,
      error: 'not_found',
    })
    expect(await auditRows()).toEqual([])
  })
})

describe('resolveProblemByOwner', () => {
  test('resolves the report and its alert, keeps the note, audits the category only', async () => {
    const stayId = await insertStay()
    const id = await send(stayId)
    expect(await openAlertCount()).toBe(1)
    const result = await resolveProblemByOwner(db, cipher, {
      reportId: id,
      ownerNote: '  Washer replaced ',
      now: later(30),
    })
    expect(result).toEqual({ ok: true, value: { alertResolved: true } })
    expect(await openAlertCount()).toBe(0)
    const row = (
      await rawRows(sql`select * from problem_report where id = ${id}`)
    )[0]
    expect(row).toMatchObject({ status: 'resolved', owner_note: null })
    // The note is stored encrypted, and reads back trimmed.
    expect(JSON.stringify(row)).not.toContain('Washer')
    const read = await readProblemText(db, cipher, { reportId: id })
    expect(read.ok && read.value.ownerNote).toBe('Washer replaced')
    const audit = (await auditRows()).filter(
      (r) => r.action === 'problem_resolved',
    )
    expect(audit).toEqual([
      {
        actor: 'owner',
        action: 'problem_resolved',
        subjectType: 'problem_report',
        subjectId: id,
        details: { category: 'water', withNote: true },
      },
    ])
    expect(JSON.stringify(await auditRows())).not.toContain('Washer')
  })

  test('a second resolve, an unknown id or a too long note is refused', async () => {
    const stayId = await insertStay()
    const id = await send(stayId)
    expect(
      await resolveProblemByOwner(db, cipher, {
        reportId: id,
        ownerNote: 'a'.repeat(1001),
        now: T0,
      }),
    ).toEqual({ ok: false, error: 'invalid' })
    await resolveProblemByOwner(db, cipher, {
      reportId: id,
      ownerNote: null,
      now: T0,
    })
    expect(
      await resolveProblemByOwner(db, cipher, {
        reportId: id,
        ownerNote: null,
        now: T0,
      }),
    ).toEqual({ ok: false, error: 'not_found' })
    expect(
      await resolveProblemByOwner(db, cipher, {
        reportId: 'x',
        ownerNote: null,
        now: T0,
      }),
    ).toEqual({ ok: false, error: 'not_found' })
  })

  test('the owner can resolve the alert alone; the report stays open, and resolving it later still works', async () => {
    const stayId = await insertStay()
    const id = await send(stayId)
    const alertId = String(
      (
        await rawRows(sql`select id from alert where kind = 'problem_report'`)
      )[0]?.id,
    )
    expect((await resolveAlertByOwner(db, { alertId, now: later(1) })).ok).toBe(
      true,
    )
    expect((await listProblemsForAdmin(db))[0]?.status).toBe('open')
    expect(
      await resolveProblemByOwner(db, cipher, {
        reportId: id,
        ownerNote: null,
        now: later(2),
      }),
    ).toEqual({ ok: true, value: { alertResolved: false } })
  })
})
