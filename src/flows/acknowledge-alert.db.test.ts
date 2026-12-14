// The owner's acknowledge against a real Postgres: the alert row and its audit entry, a second tap, unknown and
// resolved alerts.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { resolveAlertsByDedupeKey } from '#/modules/alerts/index.server'
import { newId } from '#/shared/ids'
import { auditRows, db } from './access-flows.test-support'
import {
  alertById,
  raiseDirect,
  resetAlertTables,
} from './alert-flows.test-support'
import { acknowledgeAlertByOwner } from './acknowledge-alert'

const T0 = new Date('2027-01-10T08:00:00Z')
const later = (minutes: number): Date =>
  new Date(T0.getTime() + minutes * 60_000)
const ack = (id: string, at: Date) =>
  acknowledgeAlertByOwner(id, { db, now: () => at })

beforeEach(resetAlertTables)
afterAll(async () => {
  await resetAlertTables()
  await db.$client.end()
})

describe('acknowledgeAlertByOwner', () => {
  test('stores the time and one audit entry about the alert', async () => {
    const alert = await raiseDirect({ kind: 'times_not_set' }, T0)

    const result = await ack(alert.id, later(3))

    expect(result).toMatchObject({ ok: true })
    expect((await alertById(alert.id)).acknowledgedAt).toEqual(later(3))
    expect(await auditRows()).toEqual([
      { action: 'alert_acknowledged', details: { alertId: alert.id } },
    ])
    const subject = await db.execute(
      `select actor, subject_type, subject_id from audit_log`,
    )
    expect(subject.rows).toEqual([
      { actor: 'owner', subject_type: 'alert', subject_id: alert.id },
    ])
  })

  test('a second tap keeps the first time and writes no second audit entry', async () => {
    const alert = await raiseDirect({ kind: 'times_not_set' }, T0)
    await ack(alert.id, later(3))

    const again = await ack(alert.id, later(8))

    expect(again).toMatchObject({ ok: true })
    expect((await alertById(alert.id)).acknowledgedAt).toEqual(later(3))
    expect(await auditRows()).toHaveLength(1)
  })

  test('an unknown, malformed or resolved alert is not found and audits nothing', async () => {
    const alert = await raiseDirect({ kind: 'times_not_set' }, T0)
    await resolveAlertsByDedupeKey(db, alert.dedupeKey, later(1))

    expect(await ack(alert.id, later(2))).toEqual({
      ok: false,
      error: 'not_found',
    })
    expect(await ack(newId(), later(2))).toMatchObject({ ok: false })
    expect(await ack("x' or 1=1", later(2))).toMatchObject({ ok: false })
    expect(await auditRows()).toHaveLength(0)
  })
})
