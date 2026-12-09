// The owner's stay marks and time overrides against a real Postgres: the stay row, the link expiry that follows,
// and the audit row of each.
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { applyBooking } from './apply-booking'
import { lockStayCheckIn } from './check-in-support'
import { purgeStayPersonal } from './purge-expired'
import {
  DEFAULT_EXPIRY,
  NOW,
  SETTINGS,
  applyDeps,
  at,
  auditRows,
  cipher,
  db,
  SHORT_LOCK_WAIT_MS,
  holdStayLock,
  newBookingId,
  onlyLink,
  resetTables,
  snapshot,
  stayIdOf,
} from './beds24-flows.test-support'
import {
  clearStayLeftEarly,
  clearStayNoShow,
  clearStayTimeOverride,
  markStayLeftEarly,
  markStayNoShow,
  setStayTimeOverride,
} from './stay-owner-actions'
import type { StayOwnerActionDeps } from './stay-owner-actions'

beforeEach(resetTables)
afterAll(async () => {
  await resetTables()
  await db.$client.end()
})

const deps: StayOwnerActionDeps = {
  db,
  cipher,
  now: () => NOW,
  settings: { graceDays: SETTINGS.graceDays, stayTimes: SETTINGS.stayTimes },
}
const MISSING = '019b0000-0000-7000-8000-00000000ffff'

async function bookedStay(): Promise<string> {
  const bookingId = newBookingId()
  await applyBooking(snapshot({ bookingId }), 'webhook', applyDeps())
  return stayIdOf(bookingId)
}

async function rows(query: ReturnType<typeof sql>) {
  return (await db.execute(query)).rows
}

async function marksOf(stayId: string) {
  const result = await db.execute(
    sql`select no_show_by, left_early_on, times_overridden, check_out_at from stay where id = ${stayId}`,
  )
  const row = result.rows.at(0)
  return {
    noShowBy: row?.no_show_by ?? null,
    leftEarlyOn: row?.left_early_on ?? null,
    timesOverridden: row?.times_overridden,
    checkOutAt:
      row?.check_out_at == null ? null : new Date(String(row.check_out_at)),
  }
}

describe('time override', () => {
  test('a late check-out on the departure day is saved (audited) and keeps the link expiry; clearing goes back', async () => {
    const stayId = await bookedStay()
    const lateCheckOut = at('2027-01-12T14:00:00Z')

    const set = await setStayTimeOverride(
      stayId,
      { checkInAt: null, checkOutAt: lateCheckOut },
      deps,
    )

    expect(set).toEqual({ ok: true, value: { expiryMoved: false } })
    expect(await onlyLink(stayId)).toMatchObject({ expiresAt: DEFAULT_EXPIRY })
    expect(await marksOf(stayId)).toMatchObject({
      timesOverridden: true,
      checkOutAt: lateCheckOut,
    })
    expect(await auditRows()).toEqual([
      {
        actor: 'owner',
        action: 'stay_times_overridden',
        subjectType: 'stay',
        subjectId: stayId,
        details: { fields: ['check_out'] },
      },
    ])

    const cleared = await clearStayTimeOverride(stayId, deps)
    expect(cleared).toEqual({ ok: true, value: { expiryMoved: false } })
    expect(await onlyLink(stayId)).toMatchObject({ expiresAt: DEFAULT_EXPIRY })
    expect(await marksOf(stayId)).toMatchObject({ timesOverridden: false })
    expect((await auditRows()).at(-1)).toEqual({
      actor: 'owner',
      action: 'stay_times_override_cleared',
      subjectType: 'stay',
      subjectId: stayId,
      details: { fields: ['check_out'] },
    })
  })

  // ЕСТИ takes the booked day with the override's time (decision 100), so a moved day would report the wrong date.
  test('a time on another Sofia day than the booked one is refused without writes', async () => {
    const stayId = await bookedStay()

    const results = [
      await setStayTimeOverride(
        stayId,
        { checkInAt: at('2027-01-09T10:00:00Z'), checkOutAt: null },
        deps,
      ),
      await setStayTimeOverride(
        stayId,
        { checkInAt: null, checkOutAt: at('2027-01-14T10:00:00Z') },
        deps,
      ),
      await setStayTimeOverride(
        stayId,
        {
          checkInAt: at('2027-01-10T08:00:00Z'),
          checkOutAt: at('2027-01-13T09:00:00Z'),
        },
        deps,
      ),
    ]

    for (const result of results) {
      expect(result).toEqual({ ok: false, error: 'not_booked_day' })
    }
    expect(await marksOf(stayId)).toMatchObject({ timesOverridden: false })
    expect(await onlyLink(stayId)).toMatchObject({ expiresAt: DEFAULT_EXPIRY })
    expect(await auditRows()).toEqual([])
  })

  test('clearing when there is no override writes no audit row', async () => {
    const stayId = await bookedStay()
    expect(await clearStayTimeOverride(stayId, deps)).toMatchObject({
      ok: true,
    })
    expect(await auditRows()).toEqual([])
  })

  test('an early check-in only changes no expiry', async () => {
    const stayId = await bookedStay()
    const result = await setStayTimeOverride(
      stayId,
      { checkInAt: at('2027-01-10T08:00:00Z'), checkOutAt: null },
      deps,
    )
    expect(result).toEqual({ ok: true, value: { expiryMoved: false } })
    expect((await auditRows())[0]?.details).toEqual({ fields: ['check_in'] })
  })

  test('invalid times and unknown stays are refused without writes', async () => {
    const stayId = await bookedStay()
    expect(
      await setStayTimeOverride(
        stayId,
        { checkInAt: null, checkOutAt: null },
        deps,
      ),
    ).toEqual({ ok: false, error: 'invalid_times' })
    expect(
      await setStayTimeOverride(
        MISSING,
        { checkInAt: null, checkOutAt: at('2027-01-14T10:00:00Z') },
        deps,
      ),
    ).toEqual({ ok: false, error: 'not_found' })
    expect(await clearStayTimeOverride(MISSING, deps)).toEqual({
      ok: false,
      error: 'not_found',
    })
    expect(await auditRows()).toEqual([])
  })
})

describe('no-show', () => {
  test('the owner marks and clears "did not arrive"', async () => {
    const stayId = await bookedStay()

    expect(await markStayNoShow(stayId, deps)).toEqual({
      ok: true,
      value: { expiryMoved: false },
    })
    expect(await marksOf(stayId)).toMatchObject({ noShowBy: 'owner' })
    expect(await auditRows()).toEqual([
      {
        actor: 'owner',
        action: 'stay_marked_no_show',
        subjectType: 'stay',
        subjectId: stayId,
        details: {},
      },
    ])

    expect(await clearStayNoShow(stayId, deps)).toMatchObject({ ok: true })
    expect(await marksOf(stayId)).toMatchObject({ noShowBy: null })
    expect((await auditRows()).map((r) => [r.action, r.details])).toEqual([
      ['stay_marked_no_show', {}],
      ['stay_no_show_cleared', {}],
    ])
  })

  test("Beds24's own no-show is not the owner's to clear", async () => {
    const bookingId = newBookingId()
    await applyBooking(
      snapshot({ bookingId, subStatus: 'noShow' }),
      'webhook',
      applyDeps(),
    )
    const stayId = await stayIdOf(bookingId)
    expect(await clearStayNoShow(stayId, deps)).toEqual({
      ok: false,
      error: 'not_owner_mark',
    })
    expect(await markStayNoShow(MISSING, deps)).toEqual({
      ok: false,
      error: 'not_found',
    })
  })
})

describe('no-show cleared on a stay the purge already cleared', () => {
  /** A booked stay with a completed check-in, marked "did not arrive" by the owner, then purged (decision 102). */
  async function noShowAndPurged(): Promise<string> {
    const stayId = await bookedStay()
    await db.execute(sql`
      insert into check_in (id, stay_id, status, completed_at, completed_by, guests_scanned)
      values ('ci-1', ${stayId}, 'completed', now(), 'guest', 1)`)
    await db.execute(sql`
      insert into guest (id, stay_id, check_in_id, position, is_lead, entry_method, status, citizenship_group)
      values ('g-lead', ${stayId}, 'ci-1', 1, true, 'typed', 'confirmed', 'bg')`)
    await markStayNoShow(stayId, deps)
    await db.transaction((tx) => purgeStayPersonal(tx, stayId, NOW))
    return stayId
  }

  test('reopens it as a reinstatement does: purged_at cleared, the purged guests gone, check-in started over', async () => {
    const stayId = await noShowAndPurged()

    expect(await clearStayNoShow(stayId, deps)).toMatchObject({ ok: true })

    expect(
      await rows(sql`select purged_at from stay where id = ${stayId}`),
    ).toEqual([{ purged_at: null }])
    expect(
      await rows(sql`select id from guest where stay_id = ${stayId}`),
    ).toEqual([])
    expect(
      await rows(
        sql`select status, completed_at from check_in where stay_id = ${stayId}`,
      ),
    ).toEqual([{ status: 'not_started', completed_at: null }])
  })

  test('a cancelled stay stays purged', async () => {
    const stayId = await noShowAndPurged()
    await db.execute(
      sql`update stay set status = 'cancelled' where id = ${stayId}`,
    )

    expect(await clearStayNoShow(stayId, deps)).toMatchObject({ ok: true })

    expect(
      await rows(
        sql`select purged_at is not null as purged from stay where id = ${stayId}`,
      ),
    ).toEqual([{ purged: true }])
  })

  test("answers busy and changes nothing while the stay's check-in lock is held", async () => {
    const stayId = await noShowAndPurged()
    let release: () => void = () => undefined
    let held: () => void = () => undefined
    const isHeld = new Promise<void>((resolve) => {
      held = resolve
    })
    const holder = db.transaction(async (tx) => {
      await lockStayCheckIn(tx, stayId)
      held()
      await new Promise<void>((resolve) => {
        release = resolve
      })
    })
    await isHeld

    const result = await clearStayNoShow(stayId, {
      ...deps,
      lockWaitMs: SHORT_LOCK_WAIT_MS,
    })
    release()
    await holder

    expect(result).toEqual({ ok: false, error: 'busy' })
    expect(await marksOf(stayId)).toMatchObject({ noShowBy: 'owner' })
  })
})

describe('left early', () => {
  test('marks a day inside the stay (audited) and clears it', async () => {
    const stayId = await bookedStay()
    expect(await markStayLeftEarly(stayId, '2027-01-11', deps)).toMatchObject({
      ok: true,
    })
    expect(await marksOf(stayId)).toMatchObject({ leftEarlyOn: '2027-01-11' })
    expect(await auditRows()).toEqual([
      {
        actor: 'owner',
        action: 'stay_left_early',
        subjectType: 'stay',
        subjectId: stayId,
        details: { leftEarlyOn: '2027-01-11' },
      },
    ])
    expect(await clearStayLeftEarly(stayId, deps)).toMatchObject({ ok: true })
    expect(await marksOf(stayId)).toMatchObject({ leftEarlyOn: null })
    expect((await auditRows()).at(-1)).toMatchObject({
      action: 'stay_left_early_cleared',
      subjectId: stayId,
      details: {},
    })
  })

  test('a day outside the stay is refused', async () => {
    const stayId = await bookedStay()
    expect(await markStayLeftEarly(stayId, '2027-02-01', deps)).toEqual({
      ok: false,
      error: 'invalid_day',
    })
    expect(await clearStayLeftEarly(MISSING, deps)).toEqual({
      ok: false,
      error: 'not_found',
    })
  })
})

describe('the stay lock held too long', () => {
  test('an owner action answers busy when the lock wait runs out and changes nothing', async () => {
    const stayId = await bookedStay()
    const lock = await holdStayLock(stayId)

    const result = await markStayNoShow(stayId, {
      ...deps,
      lockWaitMs: SHORT_LOCK_WAIT_MS,
    })
    await lock.release()

    expect(result).toEqual({ ok: false, error: 'busy' })
    expect(await marksOf(stayId)).toMatchObject({ noShowBy: null })
    expect(await auditRows()).toEqual([])
  })
})
