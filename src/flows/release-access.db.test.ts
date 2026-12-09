// Release access without check-in against a real Postgres: the check-in becomes released, the audit row is written,
// and the next reconciler run makes the code even before the lead time.
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { createFakeAccessProvider } from '#/integrations/fakes/access-provider'
import { getCheckIn } from '#/modules/check-in/index.server'
import {
  DAY_BEFORE,
  DEV_A10,
  auditRows,
  cipher,
  completeCheckIn,
  db,
  insertPoint,
  insertStay,
  onlyGrant,
  reconcileDepsAt,
  resetTables,
} from './access-flows.test-support'
import { reconcileAccess } from './reconcile-access'
import { releaseAccess } from './release-access'

const deps = { db, cipher, now: () => DAY_BEFORE }

beforeEach(resetTables)
afterAll(async () => {
  await resetTables()
  await db.$client.end()
})

describe('releaseAccess', () => {
  test('releases the check-in, audits it with the apartment code, and the reconciler then makes the code', async () => {
    await insertPoint()
    const stay = await insertStay({
      arrivalOn: '2027-02-10',
      departureOn: '2027-02-12',
    })

    const result = await releaseAccess(
      { stayId: stay.id, note: '  calls on arrival  ' },
      deps,
    )

    expect(result).toEqual({ ok: true, value: { stayId: stay.id } })
    const checkIn = await getCheckIn(db, stay.id)
    expect(checkIn).toMatchObject({
      status: 'released',
      releasedAt: DAY_BEFORE,
      releasedNote: 'calls on arrival',
    })
    expect(await auditRows()).toEqual([
      { action: 'access_released', details: { apartmentCode: 'A10' } },
    ])
    await reconcileAccess(
      reconcileDepsAt(
        createFakeAccessProvider({ keypads: { [DEV_A10]: [] } }),
        DAY_BEFORE,
      ),
    )
    expect((await onlyGrant(stay.id)).status).toBe('creating')
  })

  test('an unplaced stay is released without an apartment code', async () => {
    const stay = await insertStay({ apartmentId: null })

    await releaseAccess({ stayId: stay.id }, deps)

    expect(await auditRows()).toEqual([
      { action: 'access_released', details: {} },
    ])
  })

  test('refuses a second release, a completed check-in and a cancelled stay; nothing is audited', async () => {
    const released = await insertStay()
    const completed = await insertStay()
    const cancelled = await insertStay({ status: 'cancelled' })
    await releaseAccess({ stayId: released.id }, deps)
    await completeCheckIn(completed.id, DAY_BEFORE)
    await db.execute(sql`truncate audit_log`)

    const results = await Promise.all([
      releaseAccess({ stayId: released.id }, deps),
      releaseAccess({ stayId: completed.id }, deps),
      releaseAccess({ stayId: cancelled.id }, deps),
      releaseAccess({ stayId: '01a00000-0000-7000-8000-000000000000' }, deps),
      releaseAccess({ stayId: completed.id, note: 'x'.repeat(501) }, deps),
    ])

    expect(results.map((r) => (r.ok ? 'ok' : r.error))).toEqual([
      'already_released',
      'already_completed',
      'not_booked',
      'stay_not_found',
      'note_too_long',
    ])
    expect(await auditRows()).toEqual([])
  })
})
