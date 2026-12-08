// `lockbox_code_change` (owner question 11, provisional: a normal email alert): once per stay that saw the lockbox
// code, after its departure day (Sofia). Raised by the 5-minute alert checks, against a real Postgres.
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { captureLogs, db, insertStay } from './access-flows.test-support'
import {
  alertRows,
  raiseDeps,
  resetAlertTables,
} from './alert-flows.test-support'
import { LOCKBOX_CHANGE_LOOKBACK_DAYS } from './lockbox-change-alerts'
import { resolveAlertByOwner } from './resolve-alert'
import { runAlertChecks } from './run-alert-checks'

/** The default stay: 2027-01-10 → 2027-01-12. */
const DEPARTURE_DAY = new Date('2027-01-12T15:00:00Z') // 17:00 Sofia, still the departure day
const DAY_AFTER = new Date('2027-01-12T22:30:00Z') // 00:30 Sofia on 2027-01-13
const LATER = new Date('2027-01-13T10:00:00Z')
const FALLBACK_AT = new Date('2027-01-10T14:00:00Z')

const run = (now: Date) =>
  runAlertChecks({
    ...raiseDeps(now),
    linkWritesPossible: true,
    settings: {
      linkUnopenedHours: 48,
      checkinMissingHours: 24,
      checkinMissingUrgentHours: 3,
      lateBookingDelayMinutes: 60,
      estiReminderTime: '20:00',
      cutoverOn: null,
      monitorGraceMinutes: 20,
    },
    stayTimes: { checkInTime: '15:00', checkOutTime: '11:00' },
  })

async function sawLockbox(stayId: string): Promise<void> {
  await db.execute(
    sql`update stay set fallback_shown_at = ${FALLBACK_AT.toISOString()} where id = ${stayId}`,
  )
}

const lockboxRows = async () =>
  (await alertRows()).filter((r) => r.kind === 'lockbox_code_change')

beforeEach(resetAlertTables)
afterAll(async () => {
  await resetAlertTables()
  await db.$client.end()
})

describe('lockbox_code_change', () => {
  test('raised once, normal, after the departure day of a stay that saw the lockbox; the departure clean-up keeps it open', async () => {
    const stay = await insertStay()
    await sawLockbox(stay.id)

    await run(DAY_AFTER)
    await run(LATER)

    const rows = await lockboxRows()
    expect(rows.map((r) => [r.severity, r.dedupeKey, r.resolved])).toEqual([
      ['normal', `lockbox_code_change:${stay.id}`, false],
    ])
    expect(rows[0]?.title).toContain('Change the lockbox code')
  })

  test('not on the departure day itself', async () => {
    const stay = await insertStay()
    await sawLockbox(stay.id)

    await run(DEPARTURE_DAY)

    expect(await lockboxRows()).toEqual([])
  })

  test('not for a departed stay that never saw the lockbox', async () => {
    await insertStay()

    await run(LATER)

    expect(await lockboxRows()).toEqual([])
  })

  test('not twice: once the owner resolved it, later runs raise nothing new', async () => {
    const stay = await insertStay()
    await sawLockbox(stay.id)
    await run(DAY_AFTER)
    const raised = (await lockboxRows()).at(0)
    if (raised === undefined) throw new Error('no alert raised')
    await resolveAlertByOwner(db, { alertId: raised.id, now: LATER })

    await run(new Date(LATER.getTime() + 5 * 60_000))

    expect((await lockboxRows()).map((r) => r.resolved)).toEqual([true])
  })

  test(`a stay that left more than ${LOCKBOX_CHANGE_LOOKBACK_DAYS} days ago is not raised (the go-live backlog)`, async () => {
    const stay = await insertStay({
      arrivalOn: '2026-12-20',
      departureOn: '2026-12-22',
    })
    await sawLockbox(stay.id)

    const lines = await loggedLines(() => run(LATER))

    expect(await lockboxRows()).toEqual([])
    // Review WR-4: the skipped stays are counted in one log line, ids and names left out.
    const skipped = lines.filter((l) =>
      l.includes('lockbox_change_skipped_by_lookback'),
    )
    expect(skipped).toHaveLength(1)
    expect(JSON.parse(skipped[0] ?? '{}')).toMatchObject({ count: 1 })
    expect(skipped[0]).not.toContain(stay.id)
  })

  test('an unchanged backlog is logged once, not on every 5-minute run', async () => {
    const stay = await insertStay({
      arrivalOn: '2026-12-20',
      departureOn: '2026-12-22',
    })
    await sawLockbox(stay.id)
    await run(LATER)

    const lines = await loggedLines(() =>
      run(new Date(LATER.getTime() + 5 * 60_000)),
    )

    expect(
      lines.filter((l) => l.includes('lockbox_change_skipped_by_lookback')),
    ).toEqual([])
  })

  test('no lookback log line when nothing was skipped', async () => {
    const stay = await insertStay()
    await sawLockbox(stay.id)

    const lines = await loggedLines(() => run(DAY_AFTER))

    expect(
      lines.filter((l) => l.includes('lockbox_change_skipped_by_lookback')),
    ).toEqual([])
  })
})

/** The log lines written while `work` runs. */
async function loggedLines(work: () => Promise<unknown>): Promise<string[]> {
  const out = await captureLogs(async () => {
    await work()
  })
  return out.split('\n').filter((l) => l !== '')
}
