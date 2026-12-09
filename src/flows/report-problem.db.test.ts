// A guest's problem report against a real Postgres (product spec 3.6 and 3.8): one row and one urgent alert in one
// transaction, a replay of the same client id is answered with the first report, the daily cap, the reporting window,
// and the text never reaching the alert, the audit log or a log line.
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { lockNamedXact } from '#/platform/db/lock-timeout'
import {
  SHORT_LOCK_WAIT_MS,
  auditRows,
  captureLogs,
  cipher,
  db,
  insertStay,
  rawRows,
  resetTables,
} from './check-in-flows.test-support'
import { loadGuestProblems, reportProblem } from './report-problem'
import type { ReportProblemDeps } from './report-problem'

const ADMIN_ORIGIN = 'https://admin.example.test'
// The test stays arrive on 2027-01-10 and leave on 2027-01-12.
const ARRIVAL_DAY = new Date('2027-01-10T12:00:00Z')
const DAY_BEFORE = new Date('2027-01-09T12:00:00Z')
const TEXT = 'The bathroom tap drips; Maria at flat 3 heard it too'

const depsAt = (now: Date): ReportProblemDeps => ({
  db,
  cipher,
  now: () => now,
  adminOrigin: ADMIN_ORIGIN,
  linkFailureUrgentHours: 72,
})

const report = (over: Record<string, unknown> = {}) => ({
  clientId: crypto.randomUUID(),
  category: 'water',
  message: TEXT,
  ...over,
})

async function send(
  stayId: string,
  input: unknown = report(),
  now = ARRIVAL_DAY,
  held = false,
) {
  return reportProblem({ stayId, held, report: input }, depsAt(now))
}

const problemRows = (stayId?: string) =>
  rawRows(
    stayId === undefined
      ? sql`select * from problem_report order by created_at`
      : sql`select * from problem_report where stay_id = ${stayId} order by created_at`,
  )
const alertRows = () =>
  rawRows(
    sql`select kind, severity, subject_type, subject_id, dedupe_key, title, body, resolved_at from alert`,
  )

beforeEach(async () => {
  await resetTables()
  await db.execute(sql`truncate problem_report cascade`)
})
afterAll(async () => {
  await resetTables()
  await db.$client.end()
})

describe('reportProblem', () => {
  test('saves the report and raises one urgent alert about it, with the category and no text', async () => {
    const stayId = await insertStay()
    const outcome = await send(stayId)
    expect(outcome.kind).toBe('reported')
    const rows = await problemRows(stayId)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      category: 'water',
      message: null,
      status: 'open',
    })
    // The guest's words are stored encrypted only.
    expect(String(rows[0]?.message_enc)).toMatch(/^v1\./)
    expect(JSON.stringify(rows[0])).not.toContain(TEXT)
    const alerts = await alertRows()
    expect(alerts).toHaveLength(1)
    expect(alerts[0]).toMatchObject({
      kind: 'problem_report',
      severity: 'urgent',
      subject_type: 'problem_report',
      subject_id: rows[0]?.id,
      resolved_at: null,
    })
    const alertText = `${String(alerts[0]?.title)}\n${String(alerts[0]?.body)}`
    expect(alertText).toContain('water')
    expect(alertText).toContain(`${ADMIN_ORIGIN}/admin/problems`)
    expect(alertText).not.toContain('tap')
    expect(alertText).not.toContain('Maria')
  })

  test('answers with the report’s category, status and time for the page', async () => {
    const stayId = await insertStay()
    const outcome = await send(stayId)
    if (outcome.kind !== 'reported') throw new Error(outcome.kind)
    expect(outcome.report).toEqual({
      id: expect.any(String),
      category: 'water',
      status: 'open',
      createdAt: ARRIVAL_DAY.toISOString(),
      resolvedAt: null,
    })
  })

  test('a replay of the same client id returns the first report: one row, one alert', async () => {
    const stayId = await insertStay()
    const input = report()
    const first = await send(stayId, input)
    const again = await send(stayId, input)
    expect(again.kind).toBe('already_sent')
    if (first.kind !== 'reported' || again.kind !== 'already_sent') return
    expect(again.report.id).toBe(first.report.id)
    expect(await problemRows(stayId)).toHaveLength(1)
    expect(await alertRows()).toHaveLength(1)
  })

  test('a stay whose report lock stays taken answers busy and saves nothing', async () => {
    const stayId = await insertStay()
    let release: () => void = () => undefined
    let held: () => void = () => undefined
    const isHeld = new Promise<void>((resolve) => {
      held = resolve
    })
    const holder = db.transaction(async (tx) => {
      await lockNamedXact(tx, `problem_report:${stayId}`)
      held()
      await new Promise<void>((resolve) => {
        release = resolve
      })
    })
    await isHeld
    try {
      const answer = await reportProblem(
        { stayId, held: false, report: report() },
        { ...depsAt(ARRIVAL_DAY), lockWaitMs: SHORT_LOCK_WAIT_MS },
      )
      expect(answer).toEqual({ kind: 'busy' })
    } finally {
      release()
      await holder
    }
    expect(await problemRows(stayId)).toHaveLength(0)
    expect(await alertRows()).toHaveLength(0)
  })

  test('a client id another stay already used is refused, and nothing of that stay is shown', async () => {
    const stayId = await insertStay()
    const other = await insertStay()
    const input = report()
    await send(other, input)
    expect(await send(stayId, input)).toEqual({ kind: 'invalid' })
    expect(await problemRows(stayId)).toHaveLength(0)
  })

  test('a stay without an apartment can report too', async () => {
    const stayId = await insertStay()
    await db.execute(
      sql`update stay set apartment_id = null where id = ${stayId}`,
    )
    expect((await send(stayId)).kind).toBe('reported')
    expect((await problemRows(stayId))[0]?.apartment_id).toBeNull()
  })

  test.each([
    ['a category outside the list', report({ category: 'smell' })],
    ['an empty text', report({ message: '  ' })],
    ['a text over 2000 characters', report({ message: 'a'.repeat(2001) })],
    ['a client id that is not a UUID', report({ clientId: '42' })],
  ])('refuses %s', async (_label, input) => {
    const stayId = await insertStay()
    expect(await send(stayId, input)).toEqual({ kind: 'invalid' })
    expect(await problemRows()).toHaveLength(0)
  })

  test('is not available the day before arrival, for a cancelled or no-show stay, or a held link', async () => {
    const early = await insertStay()
    const cancelled = await insertStay({
      status: 'cancelled',
      cancelledAt: DAY_BEFORE,
    })
    const noShow = await insertStay({ noShowAt: ARRIVAL_DAY })
    const held = await insertStay()
    expect(await send(early, report(), DAY_BEFORE)).toEqual({
      kind: 'not_available',
    })
    expect(await send(cancelled)).toEqual({ kind: 'not_available' })
    expect(await send(noShow)).toEqual({ kind: 'not_available' })
    expect(await send(held, report(), ARRIVAL_DAY, true)).toEqual({
      kind: 'not_available',
    })
    expect(await problemRows()).toHaveLength(0)
    expect(await alertRows()).toHaveLength(0)
  })

  test('takes 10 reports a day per stay, refuses the 11th, and takes more the next day', async () => {
    const stayId = await insertStay()
    const other = await insertStay()
    const outcomes = []
    for (let i = 0; i < 11; i += 1) outcomes.push((await send(stayId)).kind)
    expect(outcomes.slice(0, 10).every((k) => k === 'reported')).toBe(true)
    expect(outcomes[10]).toBe('rate_limited')
    expect(await problemRows(stayId)).toHaveLength(10)
    // Another stay has its own count.
    expect((await send(other)).kind).toBe('reported')
    // Next day (Sofia) the count starts again.
    const nextDay = new Date('2027-01-11T08:00:00Z')
    expect((await send(stayId, report(), nextDay)).kind).toBe('reported')
  })

  test('20 reports sent at the same moment for one stay save exactly 10 and raise exactly 10 alerts', async () => {
    const stayId = await insertStay()
    const outcomes = await Promise.all(
      Array.from({ length: 20 }, () => send(stayId)),
    )
    expect(outcomes.filter((o) => o.kind === 'reported')).toHaveLength(10)
    expect(outcomes.filter((o) => o.kind === 'rate_limited')).toHaveLength(10)
    expect(await problemRows(stayId)).toHaveLength(10)
    expect(await alertRows()).toHaveLength(10)
  })

  test('the same client id sent 8 times at the same moment saves one report and raises one alert', async () => {
    const stayId = await insertStay()
    const same = report()
    const outcomes = await Promise.all(
      Array.from({ length: 8 }, () => send(stayId, same)),
    )
    expect(outcomes.filter((o) => o.kind === 'reported')).toHaveLength(1)
    expect(outcomes.filter((o) => o.kind === 'already_sent')).toHaveLength(7)
    expect(await problemRows(stayId)).toHaveLength(1)
    expect(await alertRows()).toHaveLength(1)
  })

  test('a replay is answered even when the day’s cap is reached', async () => {
    const stayId = await insertStay()
    const first = report()
    await send(stayId, first)
    for (let i = 0; i < 9; i += 1) await send(stayId)
    expect((await send(stayId, first)).kind).toBe('already_sent')
  })

  test('writes no audit row, and no log line carries the text', async () => {
    const stayId = await insertStay()
    const logs = await captureLogs(async () => {
      await send(stayId)
    })
    expect(logs).not.toContain('tap')
    expect(JSON.stringify(await auditRows())).not.toContain('tap')
  })
})

describe('loadGuestProblems', () => {
  test('lists this stay’s reports only, newest first, with no text', async () => {
    const stayId = await insertStay()
    const other = await insertStay()
    await send(stayId, report({ category: 'wifi' }), ARRIVAL_DAY)
    await send(
      stayId,
      report({ category: 'water' }),
      new Date('2027-01-10T13:00:00Z'),
    )
    await send(other, report({ category: 'appliance' }))
    const view = await loadGuestProblems(
      { stayId, held: false },
      depsAt(new Date('2027-01-10T14:00:00Z')),
    )
    expect(view.canReport).toBe(true)
    expect(view.reports.map((r) => r.category)).toEqual(['water', 'wifi'])
    expect(JSON.stringify(view)).not.toContain('tap')
  })

  test('says reporting is not open yet before the arrival day', async () => {
    const stayId = await insertStay()
    const view = await loadGuestProblems(
      { stayId, held: false },
      depsAt(DAY_BEFORE),
    )
    expect(view).toEqual({ canReport: false, reports: [] })
  })
})
