// The owner's "Resolve" on an event alert and the resolve of a departed stay's event alerts, against a real Postgres
// (final admin review ADM-1): the alert row, its audit entry, the refusals, and which alerts the departure closes.
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { ALERT_KINDS } from '#/modules/alerts'
import { recordDelivery } from '#/modules/alerts/index.server'
import { newId } from '#/shared/ids'
import { auditRows, db, insertStay } from './access-flows.test-support'
import {
  alertById,
  raiseDirect,
  resetAlertTables,
} from './alert-flows.test-support'
import { SOURCE_KINDS } from './raise-alerts'
import {
  OWNER_RESOLVABLE_KINDS,
  resolveAlertByOwner,
  resolveDepartedStayEventAlerts,
} from './resolve-alert'

/** 2027-01-10 10:00 Sofia. */
const NOW = new Date('2027-01-10T08:00:00Z')
const later = (minutes: number): Date =>
  new Date(NOW.getTime() + minutes * 60_000)

const stayRef = (
  stay: { readonly id: string; readonly bookingId: number },
  arrivalOn = '2027-01-10',
  departureOn = '2027-01-12',
) => ({
  id: stay.id,
  beds24BookingId: stay.bookingId,
  apartmentCode: 'A10',
  arrivalOn,
  departureOn,
})

async function stayAlert(
  kind: 'code_not_working' | 'code_failed',
  stay: { readonly id: string; readonly bookingId: number },
  dates: readonly [string, string] = ['2027-01-10', '2027-01-12'],
) {
  return raiseDirect({ kind, stay: stayRef(stay, ...dates) }, NOW)
}

beforeEach(resetAlertTables)
afterAll(async () => {
  await resetAlertTables()
  await db.$client.end()
})

describe('which kinds the owner may resolve', () => {
  test('exactly the kinds no check owns: the events', () => {
    const owned = new Set(Object.values(SOURCE_KINDS).flat())
    expect([...OWNER_RESOLVABLE_KINDS].sort()).toEqual(
      ALERT_KINDS.filter((k) => !owned.has(k)).sort(),
    )
    expect(OWNER_RESOLVABLE_KINDS).toEqual(
      expect.arrayContaining([
        'code_not_working',
        'code_changed',
        'problem_report',
        'lockbox_code_change',
        'near_stay_changed',
      ]),
    )
    expect(OWNER_RESOLVABLE_KINDS).not.toContain('code_failed')
  })
})

describe('resolveAlertByOwner', () => {
  test('resolves an open event alert with one alert_resolved row naming its kind', async () => {
    const stay = await insertStay()
    const alert = await stayAlert('code_not_working', stay)

    const result = await resolveAlertByOwner(db, {
      alertId: alert.id,
      now: later(5),
    })

    expect(result).toMatchObject({ ok: true })
    expect((await alertById(alert.id)).resolvedAt).toEqual(later(5))
    expect(await auditRows()).toEqual([
      { action: 'alert_resolved', details: { kind: 'code_not_working' } },
    ])
    const subject = await db.execute(
      sql`select actor, subject_type, subject_id from audit_log`,
    )
    expect(subject.rows).toEqual([
      { actor: 'owner', subject_type: 'alert', subject_id: alert.id },
    ])
  })

  test('a second press finds nothing open and writes no second row', async () => {
    const stay = await insertStay()
    const alert = await stayAlert('code_not_working', stay)
    await resolveAlertByOwner(db, { alertId: alert.id, now: later(5) })

    expect(
      await resolveAlertByOwner(db, { alertId: alert.id, now: later(6) }),
    ).toEqual({ ok: false, error: 'not_found' })
    expect((await alertById(alert.id)).resolvedAt).toEqual(later(5))
    expect(await auditRows()).toHaveLength(1)
  })

  test('an alert a check owns is refused and stays open: it clears by itself', async () => {
    const stay = await insertStay()
    const alert = await stayAlert('code_failed', stay)

    expect(
      await resolveAlertByOwner(db, { alertId: alert.id, now: later(5) }),
    ).toEqual({ ok: false, error: 'source_owned' })
    expect((await alertById(alert.id)).resolvedAt).toBeNull()
    expect(await auditRows()).toEqual([])
  })

  test('an unknown or malformed id is not found', async () => {
    for (const alertId of [newId(), "x' or 1=1"]) {
      expect(await resolveAlertByOwner(db, { alertId, now: NOW })).toEqual({
        ok: false,
        error: 'not_found',
      })
    }
  })
})

describe('resolveDepartedStayEventAlerts', () => {
  test("closes a departed stay's event alerts only; checks keep their own, current stays keep theirs", async () => {
    const gone = await insertStay({
      arrivalOn: '2027-01-06',
      departureOn: '2027-01-09',
    })
    const goneEvent = await stayAlert('code_not_working', gone, [
      '2027-01-06',
      '2027-01-09',
    ])
    const goneOwned = await stayAlert('code_failed', gone, [
      '2027-01-06',
      '2027-01-09',
    ])
    const leavingToday = await insertStay({
      arrivalOn: '2027-01-08',
      departureOn: '2027-01-10',
    })
    const todayEvent = await stayAlert('code_not_working', leavingToday, [
      '2027-01-08',
      '2027-01-10',
    ])

    for (const delivered of [goneEvent, goneOwned, todayEvent]) {
      await recordDelivery(
        db,
        delivered.id,
        [{ channel: 'email', error: null }],
        NOW,
      )
    }

    expect(await resolveDepartedStayEventAlerts(db, NOW)).toBe(1)

    expect((await alertById(goneEvent.id)).resolvedAt).toEqual(NOW)
    expect((await alertById(goneOwned.id)).resolvedAt).toBeNull()
    expect((await alertById(todayEvent.id)).resolvedAt).toBeNull()
    expect(await auditRows()).toEqual([])
  })

  test('a problem report stays open after the stay departs: the owner marks it resolved (AR-6, decision 50)', async () => {
    const gone = await insertStay({
      arrivalOn: '2027-01-06',
      departureOn: '2027-01-09',
    })
    const report = await raiseDirect(
      {
        kind: 'problem_report',
        stay: stayRef(gone, '2027-01-06', '2027-01-09'),
        reportId: newId(),
        category: 'door_access',
      },
      NOW,
    )

    expect(await resolveDepartedStayEventAlerts(db, NOW)).toBe(0)

    expect((await alertById(report.id)).resolvedAt).toBeNull()
  })
})
