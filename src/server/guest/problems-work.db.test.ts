// The report page's work functions against a real Postgres: the page view, and a send that raises the alert and
// delivers it at once (Telegram and email fakes) without the text; a replay starts no second delivery.
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import {
  cipher,
  db,
  insertStay,
  rawRows,
  resetTables,
} from '#/flows/check-in-flows.test-support'
import { resetDatabase } from '#/platform/db/reset-database.test-support'
import { testServices } from '#/flows/scheduled/jobs.test-support'
import type { StartLater } from '#/flows/scheduled/run-now'
import { canReportProblem, loadReportPage, sendReport } from './problems-work'

const ARRIVAL_DAY = new Date('2027-01-10T12:00:00Z')
const TEXT = 'Radiator in the bedroom is cold'

let started: Array<Promise<unknown>> = []
const later: StartLater = (work) => {
  started = [...started, work()]
}
async function backgroundDone(): Promise<void> {
  while (started.length > 0) {
    const pending = started
    started = []
    await Promise.all(pending)
  }
}

beforeEach(async () => {
  started = []
  await resetTables()
  await resetDatabase(db)
})
afterAll(async () => {
  await resetTables()
  await db.$client.end()
})

const report = () => ({
  clientId: crypto.randomUUID(),
  category: 'heating_cooling',
  message: TEXT,
})

describe('sendReport', () => {
  test.each(['heating_cooling', 'wifi'])(
    'a new %s report is delivered at once on both channels, with the category and no text',
    async (category) => {
      const { services, telegram, email } = testServices(ARRIVAL_DAY, {
        cipher,
      })
      const stayId = await insertStay()
      const outcome = await sendReport(
        services,
        { stayId, held: false },
        { ...report(), category },
        later,
      )
      expect(outcome.kind).toBe('reported')
      await backgroundDone()
      expect(telegram.sent).toHaveLength(1)
      expect(email.sent).toHaveLength(1)
      const sentText = JSON.stringify([...telegram.sent, ...email.sent])
      for (const delivery of [telegram.sent, email.sent])
        expect(JSON.stringify(delivery)).toContain(category)
      expect(sentText).not.toContain('Radiator')
      const alert = (
        await rawRows(sql`select telegram_sent_at, email_sent_at from alert`)
      ).at(0)
      expect(alert?.telegram_sent_at).not.toBeNull()
      expect(alert?.email_sent_at).not.toBeNull()
    },
  )

  test('a replay starts no second delivery', async () => {
    const { services } = testServices(ARRIVAL_DAY, { cipher })
    const stayId = await insertStay()
    const input = report()
    await sendReport(services, { stayId, held: false }, input, later)
    await backgroundDone()
    const again = await sendReport(
      services,
      { stayId, held: false },
      input,
      later,
    )
    expect(again.kind).toBe('already_sent')
    expect(started).toEqual([])
  })
})

describe('the page view', () => {
  test('lists the stay’s reports and says whether the form shows; before arrival it does not', async () => {
    const { services } = testServices(ARRIVAL_DAY, { cipher })
    const stayId = await insertStay()
    await sendReport(services, { stayId, held: false }, report(), later)
    await backgroundDone()
    const view = await loadReportPage(services, { stayId, held: false })
    expect(view.canReport).toBe(true)
    expect(view.reports).toHaveLength(1)
    expect(view.reports[0]).toMatchObject({
      category: 'heating_cooling',
      status: 'open',
    })
    expect(await canReportProblem(services, { stayId, held: true })).toBe(false)

    const early = testServices(new Date('2027-01-09T12:00:00Z'), { cipher })
    expect(
      await canReportProblem(early.services, { stayId, held: false }),
    ).toBe(false)
  })
})
