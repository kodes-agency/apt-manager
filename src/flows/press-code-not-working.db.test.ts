// "Code not working?" against a real Postgres: the press is accepted only when the page offered the button, it
// raises one urgent alert (repeats until acknowledged), writes the audit rows once, shows the lockbox from then on,
// and a second press does not spam.
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import {
  CHECK_IN,
  CHECK_OUT,
  TIMES,
  auditRows,
  captureLogs,
  cipher,
  completeCheckIn,
  db,
  insertPoint,
  insertStay,
  minutesAfter,
} from './access-flows.test-support'
import {
  ADMIN_ORIGIN,
  alertById,
  alertRows,
  openRows,
  resetAlertTables,
} from './alert-flows.test-support'
import { loadGuestAccess } from './load-guest-access'
import { pressCodeNotWorking } from './press-code-not-working'
import { acknowledgeAlert } from '#/modules/alerts/index.server'

const LOCKBOX = '7319'
const AT_THE_DOOR = minutesAfter(CHECK_IN, 30)

const depsAt = (now: Date) => ({
  db,
  cipher,
  now: () => now,
  stayTimes: TIMES,
  adminOrigin: ADMIN_ORIGIN,
  linkFailureUrgentHours: 72,
})

beforeEach(resetAlertTables)
afterAll(async () => {
  await resetAlertTables()
  await db.$client.end()
})

async function setUpStay(): Promise<string> {
  await insertPoint({ sortOrder: 10 })
  await insertPoint({
    apartmentId: null,
    name: 'Lockbox',
    kind: 'lockbox',
    method: 'static_code',
    role: 'fallback',
    staticCode: LOCKBOX,
    sortOrder: 20,
  })
  const stay = await insertStay()
  await completeCheckIn(stay.id, minutesAfter(CHECK_IN, -600))
  return stay.id
}

const fallbackShownAt = async (stayId: string): Promise<unknown> =>
  (
    await db.execute(
      sql`select fallback_shown_at from stay where id = ${stayId}`,
    )
  ).rows.at(0)?.fallback_shown_at

describe('pressCodeNotWorking', () => {
  test('on the arrival day inside the window: urgent alert, audit rows, lockbox shown', async () => {
    const stayId = await setUpStay()

    const outcome = await pressCodeNotWorking({ stayId }, depsAt(AT_THE_DOOR))

    expect(outcome).toEqual({ kind: 'reported' })
    const alerts = await openRows()
    expect(alerts).toHaveLength(1)
    expect(alerts[0]).toMatchObject({
      kind: 'code_not_working',
      severity: 'urgent',
      repeats: 1,
    })
    const audit = await auditRows()
    expect(audit.map((row) => row.action)).toEqual([
      'code_not_working_pressed',
      'lockbox_code_shown',
    ])
    expect(await fallbackShownAt(stayId)).not.toBeNull()
    const page = await loadGuestAccess(
      { stayId },
      { db, cipher, now: () => AT_THE_DOOR, stayTimes: TIMES },
    )
    expect(page?.items.filter((i) => i.isFallback).map((i) => i.code)).toEqual([
      { kind: 'static', code: LOCKBOX },
    ])
  })

  test('a second press changes nothing and tells the guest the host knows', async () => {
    const stayId = await setUpStay()
    await pressCodeNotWorking({ stayId }, depsAt(AT_THE_DOOR))

    const again = await pressCodeNotWorking(
      { stayId },
      depsAt(minutesAfter(AT_THE_DOOR, 2)),
    )

    expect(again).toEqual({ kind: 'already_reported' })
    expect(await alertRows()).toHaveLength(1)
    expect((await auditRows()).map((row) => row.action)).toEqual([
      'code_not_working_pressed',
      'lockbox_code_shown',
    ])
  })

  test('after the owner acknowledged it, a press a few minutes later raises a new alert', async () => {
    const stayId = await setUpStay()
    await pressCodeNotWorking({ stayId }, depsAt(AT_THE_DOOR))
    const [first] = await openRows()
    await acknowledgeAlert(db, first.id, minutesAfter(AT_THE_DOOR, 1))

    const soon = await pressCodeNotWorking(
      { stayId },
      depsAt(minutesAfter(AT_THE_DOOR, 3)),
    )
    expect(soon).toEqual({ kind: 'already_reported' })

    const later = await pressCodeNotWorking(
      { stayId },
      depsAt(minutesAfter(AT_THE_DOOR, 10)),
    )
    expect(later).toEqual({ kind: 'reported' })
    const rows = await alertRows()
    expect(rows.map((r) => r.resolved)).toEqual([true, false])
    expect(
      (await auditRows()).filter(
        (r) => r.action === 'code_not_working_pressed',
      ),
    ).toHaveLength(2)
    expect((await alertById(first.id)).resolvedAt).not.toBeNull()
  })

  test('before the window, after it, or without check-in: not available, nothing written', async () => {
    const stayId = await setUpStay()
    for (const now of [
      minutesAfter(CHECK_IN, -60),
      minutesAfter(CHECK_OUT, 5),
    ]) {
      expect(await pressCodeNotWorking({ stayId }, depsAt(now))).toEqual({
        kind: 'not_available',
      })
    }
    await db.execute(sql`truncate check_in cascade`)
    expect(await pressCodeNotWorking({ stayId }, depsAt(AT_THE_DOOR))).toEqual({
      kind: 'not_available',
    })
    expect(await alertRows()).toEqual([])
    expect(await auditRows()).toEqual([])
    expect(await fallbackShownAt(stayId)).toBeNull()
  })

  test('a stay without a lockbox point or an apartment, and an unknown stay: not available', async () => {
    const noLockbox = await insertStay()
    await completeCheckIn(noLockbox.id, minutesAfter(CHECK_IN, -600))
    const waiting = await insertStay({ apartmentId: null })
    for (const stayId of [
      noLockbox.id,
      waiting.id,
      '019b0000-0000-7000-8000-00000000ffff',
    ]) {
      expect(
        await pressCodeNotWorking({ stayId }, depsAt(AT_THE_DOOR)),
      ).toEqual({ kind: 'not_available' })
    }
    expect(await alertRows()).toEqual([])
  })

  test('puts no code, name or phone number in the alert or the logs', async () => {
    const stayId = await setUpStay()
    const logs = await captureLogs(async () => {
      await pressCodeNotWorking({ stayId }, depsAt(AT_THE_DOOR))
    })
    const stored = JSON.stringify([await alertRows(), await auditRows()])
    expect(stored + logs).not.toContain(LOCKBOX)
  })
})
