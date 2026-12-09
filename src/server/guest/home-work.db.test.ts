// The guest home's work against a real Postgres: the house-rules signs it shows, and a stored house-rules value the
// app cannot read, which must not take every guest's home down with it.
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import {
  captureLogs,
  cipher,
  db,
  insertStay,
  resetTables,
} from '#/flows/check-in-flows.test-support'
import { testServices } from '#/flows/scheduled/jobs.test-support'
import { resetDatabase } from '#/platform/db/reset-database.test-support'
import { loadGuestHomeAnswer } from './home-work'
import type { GuestHomeAnswer } from './home-work'

const ARRIVAL_DAY = new Date('2027-01-10T12:00:00Z')
const RULES_TEXT = { en: 'Quiet after 22:00', bg: 'Тишина след 22:00' }
const HIGHLIGHT = {
  sign: 'quiet',
  kind: 'asked',
  title: { en: 'Quiet nights', bg: 'Тихи нощи' },
  detail: { en: '', bg: '' },
}

beforeEach(async () => {
  await resetTables()
  await resetDatabase(db)
})
afterAll(async () => {
  await resetTables()
  await db.$client.end()
})

async function storeHouseRules(value: unknown): Promise<void> {
  await db.execute(sql`
    insert into setting (key, value) values ('checkin.house_rules', ${JSON.stringify(value)}::jsonb)
    on conflict (key) do update set value = excluded.value`)
}

function okAnswer(
  answer: GuestHomeAnswer,
): Extract<GuestHomeAnswer, { kind: 'ok' }> {
  if (answer.kind !== 'ok') throw new Error('expected the home to open')
  return answer
}

describe('loadGuestHomeAnswer', () => {
  test('shows the house rules when the owner highlighted some', async () => {
    const { services } = testServices(ARRIVAL_DAY, { cipher })
    const stayId = await insertStay()
    await storeHouseRules({
      version: 3,
      text: RULES_TEXT,
      highlights: [HIGHLIGHT],
    })

    const answer = okAnswer(
      await loadGuestHomeAnswer(services, { stayId, held: false }),
    )

    expect(answer.result.kind).toBe('home')
    expect(answer.houseRules).toMatchObject({
      version: 3,
      highlights: [HIGHLIGHT],
    })
    expect(answer.canReportProblem).toBe(true)
  })

  test('a stored house-rules value it cannot read gives a home without rules and logs the stay id only', async () => {
    const { services } = testServices(ARRIVAL_DAY, { cipher })
    const stayId = await insertStay()
    await storeHouseRules({ version: 'two', text: 'Secret wifi word 4711' })
    let answer: GuestHomeAnswer = { kind: 'unavailable' }

    const logs = await captureLogs(async () => {
      answer = await loadGuestHomeAnswer(services, { stayId, held: false })
    })

    const opened = okAnswer(answer)
    expect(opened.result.kind).toBe('home')
    expect(opened.houseRules).toBeNull()
    expect(logs).toContain('guest_home_house_rules_unreadable')
    expect(logs).toContain(stayId)
    expect(logs).not.toContain('Secret wifi word')
  })

  test('a stay that does not exist is unavailable', async () => {
    const { services } = testServices(ARRIVAL_DAY, { cipher })

    const answer = await loadGuestHomeAnswer(services, {
      stayId: '019b0000-0000-7000-8000-00000000dead',
      held: false,
    })

    expect(answer).toEqual({ kind: 'unavailable' })
  })
})
