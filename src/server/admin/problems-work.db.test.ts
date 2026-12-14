// The problems page's work functions against a real Postgres: open and resolved split, the audited text, resolving
// with a note, and the stay page's list.
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import {
  auditRows,
  cipher,
  db,
  insertStay,
  resetTables,
} from '#/flows/check-in-flows.test-support'
import { listStayProblemsForAdmin } from '#/flows/problem-admin'
import { reportProblem } from '#/flows/report-problem'
import { testServices } from '#/flows/scheduled/jobs.test-support'
import {
  loadProblemsView,
  openProblemText,
  resolveProblemFromAdmin,
} from './problems-work'

const NOW = new Date('2027-01-10T12:00:00Z')
const { services } = testServices(NOW, { cipher })

async function send(stayId: string, message: string): Promise<string> {
  const outcome = await reportProblem(
    {
      stayId,
      held: false,
      report: { clientId: crypto.randomUUID(), category: 'wifi', message },
    },
    {
      db,
      cipher,
      now: () => NOW,
      adminOrigin: services.adminOrigin,
      linkFailureUrgentHours: 72,
    },
  )
  if (outcome.kind !== 'reported') throw new Error(outcome.kind)
  return outcome.report.id
}

beforeEach(async () => {
  await resetTables()
  await db.execute(sql`truncate problem_report cascade`)
})
afterAll(async () => {
  await resetTables()
  await db.$client.end()
})

describe('the problems page', () => {
  test('splits open and resolved, never with the text; the text comes back audited', async () => {
    const stayId = await insertStay()
    const open = await send(stayId, 'Router light is red')
    const done = await send(stayId, 'Slow Wi-Fi')
    expect(
      await resolveProblemFromAdmin(services, {
        reportId: done,
        ownerNote: 'Restarted the router',
      }),
    ).toBe('resolved')

    const view = await loadProblemsView(services)
    expect(view.open.map((p) => p.id)).toEqual([open])
    expect(view.resolved.map((p) => p.id)).toEqual([done])
    expect(JSON.stringify(view)).not.toContain('Router light')

    expect(await openProblemText(services, done)).toEqual({
      kind: 'ok',
      message: 'Slow Wi-Fi',
      ownerNote: 'Restarted the router',
      purged: false,
    })
    expect((await auditRows()).map((r) => r.action)).toEqual([
      'problem_resolved',
      'problem_report_viewed',
    ])
  })

  test('refuses an unknown report and a note over 1000 characters', async () => {
    const stayId = await insertStay()
    const id = await send(stayId, 'x')
    expect(await openProblemText(services, 'nope')).toEqual({
      kind: 'not_found',
    })
    expect(
      await resolveProblemFromAdmin(services, {
        reportId: id,
        ownerNote: 'a'.repeat(1001),
      }),
    ).toBe('invalid')
    expect(
      await resolveProblemFromAdmin(services, {
        reportId: crypto.randomUUID(),
      }),
    ).toBe('not_found')
  })

  test('the stay page lists only that stay’s reports', async () => {
    const stayId = await insertStay()
    const other = await insertStay()
    const mine = await send(stayId, 'x')
    await send(other, 'y')
    // The stay page's detail load reads its list through this flow function.
    expect(
      (await listStayProblemsForAdmin(services.db, stayId)).map((p) => p.id),
    ).toEqual([mine])
  })
})
