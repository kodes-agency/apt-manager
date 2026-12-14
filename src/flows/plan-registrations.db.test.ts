// Planning the ЕСТИ rows against a real Postgres with the real planner and registration repo: rows are added once
// and the plan settles, blockers name kinds and fields only, a window also covers stays with pending rows, edits
// before export replace pending rows, and two plans at once never add a guest twice.
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import {
  A10_ID,
  ANNA,
  ARRIVAL_EVENING,
  IVAN,
  PERSONAL_VALUES,
  addConfirmedGuest,
  db,
  insertStay,
  planDepsAt,
  resetTables,
  rowsOf,
  setApartment,
  setStay,
  settleRegistrations,
} from './esti-flows.test-support'
import type { SettleSummary } from './esti-flows.test-support'

beforeEach(resetTables)
afterAll(async () => {
  // Leave nothing behind for the next file.
  await resetTables()
  await db.$client.end()
})

function summary(
  result: Awaited<ReturnType<typeof settleRegistrations>>,
): SettleSummary {
  if (!result.ok) throw new Error(`plan failed: ${result.error}`)
  return result.value
}

describe('one stay', () => {
  test('adds one pending NEW row per confirmed guest, then settles', async () => {
    const stayId = await insertStay()
    const ivan = await addConfirmedGuest(stayId, IVAN)
    const anna = await addConfirmedGuest(stayId, ANNA)
    const deps = planDepsAt(ARRIVAL_EVENING)

    const first = summary(await settleRegistrations({ stayId }, deps))
    const second = summary(await settleRegistrations({ stayId }, deps))

    expect(first).toMatchObject({ added: 2, voided: 0 })
    const [state] = first.stays
    expect(state).toMatchObject({ stayId, apartmentId: A10_ID, blockers: [] })
    expect(state.exportableIds).toHaveLength(2)
    expect(second).toMatchObject({ added: 0, voided: 0 })
    expect(second.stays[0].exportableIds).toEqual(state.exportableIds)
    const rows = await rowsOf(stayId)
    expect(rows.map((r) => [r.guestId, r.action, r.status])).toEqual([
      [ivan, 'NEW', 'pending'],
      [anna, 'NEW', 'pending'],
    ])
    expect(rows[0].snapshot).toMatchObject({
      arrivalOn: '2027-01-10',
      departureOn: '2027-01-12',
      checkInTime: '15:00',
      checkOutTime: '11:00',
      room: 'A10',
      avgNightPrice: '120.00',
    })
  })

  test('an edit before export voids the pending row and adds a new one', async () => {
    const stayId = await insertStay()
    await addConfirmedGuest(stayId, IVAN)
    const deps = planDepsAt(ARRIVAL_EVENING)
    await settleRegistrations({ stayId }, deps)
    await setStay(stayId, { departureOn: '2027-01-13' })

    const replanned = summary(await settleRegistrations({ stayId }, deps))

    expect(replanned).toMatchObject({ added: 1, voided: 1 })
    expect((await rowsOf(stayId)).map((r) => [r.action, r.status])).toEqual([
      ['NEW', 'void'],
      ['NEW', 'pending'],
    ])
  })

  test('blockers name the kind and field, never a value', async () => {
    const stayId = await insertStay()
    const guestId = await addConfirmedGuest(stayId, IVAN)
    await setApartment(A10_ID, { price: null })

    const noTimes = summary(
      await settleRegistrations(
        { stayId },
        planDepsAt(ARRIVAL_EVENING, { checkInTime: null, checkOutTime: null }),
      ),
    )

    expect(noTimes.stays[0].blockers).toEqual([
      { guestId, apartmentId: A10_ID, kind: 'price_missing' },
    ])
    await setApartment(A10_ID, { price: '100.00' })
    const times = summary(
      await settleRegistrations(
        { stayId },
        planDepsAt(ARRIVAL_EVENING, { checkInTime: null, checkOutTime: null }),
      ),
    )
    expect(times.stays[0].blockers).toEqual([
      { guestId, apartmentId: A10_ID, kind: 'times_not_set' },
    ])
    const text = JSON.stringify([noTimes, times])
    for (const value of PERSONAL_VALUES) expect(text).not.toContain(value)
    expect(await rowsOf(stayId)).toEqual([])
  })

  test('a stay waiting for an apartment is blocked without rows', async () => {
    const stayId = await insertStay({ apartmentId: null })
    await addConfirmedGuest(stayId, IVAN)

    const result = summary(
      await settleRegistrations({ stayId }, planDepsAt(ARRIVAL_EVENING)),
    )

    expect(result.stays[0].blockers).toEqual([
      { guestId: null, apartmentId: null, kind: 'apartment_unassigned' },
    ])
    expect(await rowsOf(stayId)).toEqual([])
  })

  test('an apartment with no ЕСТИ place id blocks its guests', async () => {
    const stayId = await insertStay()
    const guestId = await addConfirmedGuest(stayId, ANNA)
    await setApartment(A10_ID, { placeUin: null })

    const result = summary(
      await settleRegistrations({ stayId }, planDepsAt(ARRIVAL_EVENING)),
    )

    expect(result.stays[0].blockers).toEqual([
      { guestId, apartmentId: A10_ID, kind: 'place_uin_missing' },
    ])
  })

  test('an unknown stay is reported', async () => {
    expect(
      await settleRegistrations(
        { stayId: '019b0000-0000-7000-8000-0000000000ee' },
        planDepsAt(ARRIVAL_EVENING),
      ),
    ).toEqual({ ok: false, error: 'stay_not_found' })
  })
})

describe('a window', () => {
  test('plans the stays in the window and the stays with pending rows outside it', async () => {
    const inWindow = await insertStay()
    await addConfirmedGuest(inWindow, IVAN)
    const later = await insertStay({
      arrivalOn: '2027-03-01',
      departureOn: '2027-03-03',
    })
    await addConfirmedGuest(later, ANNA)
    await settleRegistrations({ stayId: later }, planDepsAt(ARRIVAL_EVENING))
    await setStay(later, { departureOn: '2027-03-04' })

    const result = summary(
      await settleRegistrations(
        { window: { fromDay: '2027-01-09', toDay: '2027-01-11' } },
        planDepsAt(ARRIVAL_EVENING),
      ),
    )

    expect(result.stays.map((s) => s.stayId).sort()).toEqual(
      [inWindow, later].sort(),
    )
    expect(result).toMatchObject({ added: 2, voided: 1 })
  })

  test('an invalid window is refused', async () => {
    expect(
      await settleRegistrations(
        { window: { fromDay: '2027-01-11', toDay: '2027-01-09' } },
        planDepsAt(ARRIVAL_EVENING),
      ),
    ).toEqual({ ok: false, error: 'invalid_window' })
  })
})

describe('concurrency', () => {
  test('plans of the same stay at once add each guest once', async () => {
    const deps = planDepsAt(ARRIVAL_EVENING)
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const stayId = await insertStay()
      await addConfirmedGuest(stayId, IVAN)
      await addConfirmedGuest(stayId, ANNA)
      // Warm the pool so the runs really overlap.
      await Promise.all([1, 2, 3, 4].map(() => db.execute(sql`select 1`)))

      const results = await Promise.all(
        [1, 2, 3, 4].map(() => settleRegistrations({ stayId }, deps)),
      )

      expect(results.map((r) => summary(r).added).sort()).toEqual([0, 0, 0, 2])
      expect(await rowsOf(stayId)).toHaveLength(2)
    }
  })
})
