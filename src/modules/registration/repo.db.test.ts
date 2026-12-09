// The registration repo against a real Postgres: a plan from planRegistrationRows applied (rows added with their
// snapshot, rows voided), read back as ExistingRegistration so re-planning settles, export batches marked submitted
// or discarded, and the purge of row_hash. Stays, check-ins and guests are made with plain SQL (another module).
import { resetDatabase } from '#/platform/db/reset-database.test-support'
import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, afterEach, describe, expect, inject, test } from 'vitest'
import {
  BG_IDENTITY,
  DE_IDENTITY,
  hashKey,
} from './model/fixtures.test-support'
import { planRegistrationRows } from './model/plan-rows'
import { isRowHashCurrent } from './model/row-hash'
import type { PlanInput, RegistrationPlan } from './model/plan-rows'
import type { PlanApartment, PlanGuest, PlanStay } from './model/types'
import {
  applyRegistrationPlan,
  clearRowHashesOfPurgedStays,
  createExportBatch,
  discardBatch,
  hasReportedRegistrations,
  listBatchRegistrations,
  listPendingRegistrations,
  listStayRegistrations,
  markBatchSubmitted,
  markDoneInPortal,
  purgeRowHashes,
  setEstiRegistrationId,
} from './repo'
import type { RegistrationRecord } from './repo'
import { registration, registrationBatch } from './schema'
import { insertStay } from '../../../test/support/insert-stay'

const db = drizzle(inject('databaseUrl'))
const AT = new Date('2027-01-10T20:00:00.000Z')
const LATER = new Date('2027-01-11T09:00:00.000Z')
const KEY = hashKey()

const A10: PlanApartment = {
  id: '019b0000-0000-7000-8000-000000000a10',
  code: 'A10',
  floor: 3,
  placeUin: 'СФ-3РФ-1Ц9-А0',
  defaultNightPrice: '120.00',
}
const A11: PlanApartment = {
  id: '019b0000-0000-7000-8000-000000000a11',
  code: 'A11',
  floor: 3,
  placeUin: 'СФ-3РШ-1Ц9-А0',
  defaultNightPrice: '110.00',
}

afterEach(async () => {
  await resetDatabase(db)
})

afterAll(async () => {
  await db.$client.end()
})

interface Fixture {
  readonly stay: PlanStay
  readonly guests: readonly PlanGuest[]
}

async function makeStayWithGuests(
  apartmentId: string,
  identities: readonly (typeof BG_IDENTITY)[] = [BG_IDENTITY],
): Promise<Fixture> {
  const stayId = randomUUID()
  const checkInId = randomUUID()
  await insertStay(db, {
    id: stayId,
    apartmentId,
    departureOn: '2027-01-13',
  })
  await db.execute(
    sql`insert into check_in (id, stay_id, status, completed_at, completed_by) values (${checkInId}, ${stayId}, 'completed', now(), 'guest')`,
  )
  const guests = await Promise.all(
    identities.map(async (identity, index) => {
      const id = randomUUID()
      await db.execute(sql`
        insert into guest (id, stay_id, check_in_id, position, is_lead, entry_method, status, citizenship_group)
        values (${id}, ${stayId}, ${checkInId}, ${index + 1}, ${index === 0}, 'typed', 'confirmed', 'bg')`)
      const planGuest: PlanGuest = {
        id,
        status: 'confirmed',
        arrivalOn: null,
        departureOn: null,
        identity,
      }
      return planGuest
    }),
  )
  const stay: PlanStay = {
    id: stayId,
    status: 'confirmed',
    apartmentId,
    arrivalOn: '2027-01-10',
    departureOn: '2027-01-13',
    isNoShow: false,
    leftEarlyOn: null,
    priceOverride: null,
    checkInTime: '15:00',
    checkOutTime: '11:00',
    checkInOverridden: false,
    checkOutOverridden: false,
  }
  return { stay, guests }
}

async function plan(
  fixture: Fixture,
  patch: Partial<PlanInput> = {},
): Promise<RegistrationPlan> {
  return planRegistrationRows({
    stay: fixture.stay,
    guests: fixture.guests,
    apartments: [A10, A11],
    existingRows: await listStayRegistrations(db, fixture.stay.id),
    hashKey: KEY,
    ...patch,
  })
}

async function planAndApply(
  fixture: Fixture,
  patch: Partial<PlanInput> = {},
): Promise<RegistrationPlan> {
  const result = await plan(fixture, patch)
  const applied = await applyRegistrationPlan(db, result)
  expect(applied.ok).toBe(true)
  return result
}

async function exportPending(apartmentId: string): Promise<string> {
  const pending = await listPendingRegistrations(db, { apartmentId })
  const batch = await createExportBatch(db, {
    apartmentId,
    placeUin: pending[0]?.placeUin ?? '',
    registrationIds: pending.map((r) => r.id),
    at: AT,
  })
  if (!batch.ok) throw new Error(`export failed: ${batch.error.kind}`)
  return batch.value.id
}

function byId(
  rows: readonly RegistrationRecord[],
  id: string,
): RegistrationRecord | undefined {
  return rows.find((r) => r.id === id)
}

describe('applyRegistrationPlan and listStayRegistrations', () => {
  test('stores planned rows with their snapshot and reads them back as the model expects', async () => {
    const fixture = await makeStayWithGuests(A10.id, [BG_IDENTITY, DE_IDENTITY])
    const applied = await planAndApply(fixture)
    expect(applied.toAdd).toHaveLength(2)

    const rows = await listStayRegistrations(db, fixture.stay.id)
    expect(rows).toHaveLength(2)
    for (const planned of applied.toAdd) {
      const stored = byId(rows, planned.id)
      expect(stored).toMatchObject({
        stayId: fixture.stay.id,
        guestId: planned.guestId,
        apartmentId: A10.id,
        placeUin: A10.placeUin,
        registerUin: planned.registerUin,
        action: 'NEW',
        status: 'pending',
        rowHash: planned.rowHash,
        snapshot: planned.snapshot,
        estiRegistrationId: null,
        batchId: null,
        voidReason: null,
      })
      expect(stored?.createdAt).toBeInstanceOf(Date)
    }
    expect(rows[0]?.snapshot).toEqual({
      arrivalOn: '2027-01-10',
      departureOn: '2027-01-13',
      checkInTime: '15:00',
      checkOutTime: '11:00',
      room: 'A10',
      avgNightPrice: '120.00',
      overrides: { price: false, checkInTime: false, checkOutTime: false },
    })
  })

  test('stores the snapshot times as Sofia instants', async () => {
    const fixture = await makeStayWithGuests(A10.id)
    await planAndApply(fixture)
    const row = (
      await db
        .select({ in: registration.checkInAt, out: registration.checkOutAt })
        .from(registration)
    ).at(0)
    expect(row?.in?.toISOString()).toBe('2027-01-10T13:00:00.000Z')
    expect(row?.out?.toISOString()).toBe('2027-01-13T09:00:00.000Z')
  })

  test('re-planning from the stored rows changes nothing (the round trip is faithful)', async () => {
    const fixture = await makeStayWithGuests(A10.id, [BG_IDENTITY, DE_IDENTITY])
    await planAndApply(fixture)
    const again = await plan(fixture)
    expect(again.toAdd).toEqual([])
    expect(again.toVoid).toEqual([])
  })

  test('an edit before export voids the pending row and adds a fresh NEW', async () => {
    const fixture = await makeStayWithGuests(A10.id)
    const first = await planAndApply(fixture)
    const edited: Fixture = {
      ...fixture,
      guests: fixture.guests.map((g) => ({
        ...g,
        identity: { ...BG_IDENTITY, documentNumber: '987654321' },
      })),
    }
    const second = await planAndApply(edited)
    expect(second.toVoid).toEqual([
      { id: first.toAdd[0]?.id, reason: 'values_changed' },
    ])
    const rows = await listStayRegistrations(db, fixture.stay.id)
    expect(rows.map((r) => [r.action, r.status, r.voidReason])).toEqual([
      ['NEW', 'void', 'values_changed'],
      ['NEW', 'pending', null],
    ])
  })

  test('a plan that voids a row no longer pending writes nothing and names the row', async () => {
    const fixture = await makeStayWithGuests(A10.id)
    const first = await planAndApply(fixture)
    const stale = await plan(fixture, {
      guests: fixture.guests.map((g) => ({
        ...g,
        identity: { ...BG_IDENTITY, documentNumber: '555' },
      })),
    })
    await exportPending(A10.id)
    const result = await applyRegistrationPlan(db, stale)
    expect(result).toEqual({
      ok: false,
      error: {
        kind: 'rows_not_pending',
        registrationIds: [first.toAdd[0]?.id],
      },
    })
    const rows = await listStayRegistrations(db, fixture.stay.id)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.status).toBe('exported')
  })

  test('an empty plan is a no-op', async () => {
    expect(await applyRegistrationPlan(db, { toAdd: [], toVoid: [] })).toEqual({
      ok: true,
      value: { added: 0, voided: 0 },
    })
  })
})

describe('export batches', () => {
  test('createExportBatch marks the rows exported in one batch row', async () => {
    const fixture = await makeStayWithGuests(A10.id, [BG_IDENTITY, DE_IDENTITY])
    await planAndApply(fixture)
    expect(await hasReportedRegistrations(db, fixture.stay.id)).toBe(false)
    const batchId = await exportPending(A10.id)

    const batch = (
      await db
        .select()
        .from(registrationBatch)
        .where(eq(registrationBatch.id, batchId))
    ).at(0)
    expect(batch).toMatchObject({
      apartmentId: A10.id,
      placeUin: A10.placeUin,
      channel: 'esti_csv',
      rowCount: 2,
      exportedAt: AT,
      submittedAt: null,
    })
    const rows = await listStayRegistrations(db, fixture.stay.id)
    for (const row of rows)
      expect(row).toMatchObject({ status: 'exported', batchId, exportedAt: AT })
    expect(await listPendingRegistrations(db, { apartmentId: A10.id })).toEqual(
      [],
    )
    expect(await hasReportedRegistrations(db, fixture.stay.id)).toBe(true)
  })

  test('refuses rows that are not pending at that place, and writes nothing', async () => {
    const atA10 = await makeStayWithGuests(A10.id)
    const atA11 = await makeStayWithGuests(A11.id, [DE_IDENTITY])
    await planAndApply(atA10)
    await planAndApply(atA11)
    const a10Rows = await listPendingRegistrations(db, { apartmentId: A10.id })
    const a11Rows = await listPendingRegistrations(db, { apartmentId: A11.id })
    const ids = [...a10Rows, ...a11Rows].map((r) => r.id)
    const result = await createExportBatch(db, {
      apartmentId: A10.id,
      placeUin: A10.placeUin ?? '',
      registrationIds: ids,
      at: AT,
    })
    expect(result).toEqual({
      ok: false,
      error: {
        kind: 'rows_not_pending',
        registrationIds: a11Rows.map((r) => r.id),
      },
    })
    expect(await db.select().from(registrationBatch)).toEqual([])
    expect(await listPendingRegistrations(db)).toHaveLength(2)
  })

  test('mark submitted moves the rows to submitted once', async () => {
    const fixture = await makeStayWithGuests(A10.id)
    await planAndApply(fixture)
    const batchId = await exportPending(A10.id)
    const submitted = await markBatchSubmitted(db, batchId, LATER)
    expect(submitted).toMatchObject({
      ok: true,
      value: { id: batchId, submittedAt: LATER, rowCount: 1 },
    })
    const row = (await listStayRegistrations(db, fixture.stay.id)).at(0)
    expect(row?.status).toBe('submitted')
    expect(await markBatchSubmitted(db, batchId, LATER)).toEqual({
      ok: false,
      error: { kind: 'already_submitted' },
    })
    expect(await discardBatch(db, batchId, LATER)).toEqual({
      ok: false,
      error: { kind: 'already_submitted' },
    })
    expect(await markBatchSubmitted(db, randomUUID(), LATER)).toEqual({
      ok: false,
      error: { kind: 'not_found' },
    })
  })

  test('discard puts the rows back to pending, and a discarded batch cannot be submitted', async () => {
    const fixture = await makeStayWithGuests(A10.id)
    await planAndApply(fixture)
    const batchId = await exportPending(A10.id)
    const discarded = await discardBatch(db, batchId, LATER)
    expect(discarded).toMatchObject({
      ok: true,
      value: { id: batchId, discardedAt: LATER },
    })
    const row = (await listStayRegistrations(db, fixture.stay.id)).at(0)
    expect(row).toMatchObject({
      status: 'pending',
      batchId: null,
      exportedAt: null,
    })
    expect(await markBatchSubmitted(db, batchId, LATER)).toEqual({
      ok: false,
      error: { kind: 'discarded' },
    })
    expect(await hasReportedRegistrations(db, fixture.stay.id)).toBe(false)
  })
})

describe('after export (frozen snapshot, decision 107)', () => {
  test('a changed default price makes no UPD; a stay price override does, with the same register uin', async () => {
    const fixture = await makeStayWithGuests(A10.id)
    const first = await planAndApply(fixture)
    const batchId = await exportPending(A10.id)
    await markBatchSubmitted(db, batchId, LATER)

    const newDefault = await plan(fixture, {
      apartments: [{ ...A10, defaultNightPrice: '150.00' }, A11],
    })
    expect(newDefault.toAdd).toEqual([])

    const overridden = await planAndApply(
      { ...fixture, stay: { ...fixture.stay, priceOverride: '99.00' } },
      { apartments: [{ ...A10, defaultNightPrice: '150.00' }, A11] },
    )
    expect(overridden.toAdd).toHaveLength(1)
    expect(overridden.toAdd[0]).toMatchObject({
      action: 'UPD',
      registerUin: first.toAdd[0]?.registerUin,
    })
    const rows = await listStayRegistrations(db, fixture.stay.id)
    expect(rows.at(-1)?.snapshot?.avgNightPrice).toBe('99.00')
  })

  test('markDoneInPortal closes a pending correction, not a NEW row', async () => {
    const fixture = await makeStayWithGuests(A10.id)
    const first = await planAndApply(fixture)
    await exportPending(A10.id)
    const cancelled = await planAndApply({
      ...fixture,
      stay: { ...fixture.stay, status: 'cancelled' },
    })
    const del = cancelled.toAdd.at(0)
    expect(del?.action).toBe('DEL')
    expect(
      await markDoneInPortal(db, first.toAdd.at(0)?.id ?? '', LATER),
    ).toEqual({
      ok: false,
      error: { kind: 'not_a_pending_correction' },
    })
    expect(await markDoneInPortal(db, del?.id ?? '', LATER)).toEqual({
      ok: true,
      value: undefined,
    })
    const rows = await listStayRegistrations(db, fixture.stay.id)
    expect(byId(rows, del?.id ?? '')).toMatchObject({
      status: 'done_in_portal',
      doneAt: LATER,
    })
    expect(await markDoneInPortal(db, randomUUID(), LATER)).toEqual({
      ok: false,
      error: { kind: 'not_found' },
    })
  })
})

describe('purge', () => {
  test('purgeRowHashes clears row_hash of the stay only and keeps the rows', async () => {
    const one = await makeStayWithGuests(A10.id, [BG_IDENTITY, DE_IDENTITY])
    const two = await makeStayWithGuests(A11.id)
    await planAndApply(one)
    await planAndApply(two)
    expect(await purgeRowHashes(db, one.stay.id)).toBe(2)
    expect(await purgeRowHashes(db, one.stay.id)).toBe(0)
    const purged = await listStayRegistrations(db, one.stay.id)
    expect(purged.map((r) => r.rowHash)).toEqual([null, null])
    expect(purged[0]?.snapshot).not.toBeNull()
    const kept = await listStayRegistrations(db, two.stay.id)
    expect(kept[0]?.rowHash).toMatch(/^[0-9a-f]{64}$/)
  })

  test('purgeRowHashes clears the ЕСТИ registration id too, on the stay only', async () => {
    const one = await makeStayWithGuests(A10.id)
    const two = await makeStayWithGuests(A11.id)
    await planAndApply(one)
    await planAndApply(two)
    await exportPending(A10.id)
    await exportPending(A11.id)
    const [purgedRow] = await listStayRegistrations(db, one.stay.id)
    const [keptRow] = await listStayRegistrations(db, two.stay.id)
    await setEstiRegistrationId(db, purgedRow.id, 'R-1')
    await setEstiRegistrationId(db, keptRow.id, 'R-2')

    expect(await purgeRowHashes(db, one.stay.id)).toBe(1)
    expect(await purgeRowHashes(db, one.stay.id)).toBe(0)

    expect(
      (await listStayRegistrations(db, one.stay.id))[0]?.estiRegistrationId,
    ).toBeNull()
    expect(
      (await listStayRegistrations(db, two.stay.id))[0]?.estiRegistrationId,
    ).toBe('R-2')
  })

  test('a row whose hash is already gone still loses its ЕСТИ id', async () => {
    const fixture = await makeStayWithGuests(A10.id)
    await planAndApply(fixture)
    await exportPending(A10.id)
    const [row] = await listStayRegistrations(db, fixture.stay.id)
    await purgeRowHashes(db, fixture.stay.id)
    await setEstiRegistrationId(db, row.id, 'R-3')

    expect(await purgeRowHashes(db, fixture.stay.id)).toBe(1)
    expect(
      (await listStayRegistrations(db, fixture.stay.id))[0]?.estiRegistrationId,
    ).toBeNull()
  })

  test('clearRowHashesOfPurgedStays clears the rows of purged stays only', async () => {
    const purged = await makeStayWithGuests(A10.id, [BG_IDENTITY, DE_IDENTITY])
    const kept = await makeStayWithGuests(A11.id)
    await planAndApply(purged)
    await planAndApply(kept)
    await db.execute(
      sql`update stay set purged_at = ${LATER.toISOString()} where id = ${purged.stay.id}`,
    )

    expect(await clearRowHashesOfPurgedStays(db)).toBe(2)
    expect(await clearRowHashesOfPurgedStays(db)).toBe(0)

    expect(
      (await listStayRegistrations(db, purged.stay.id)).map((r) => r.rowHash),
    ).toEqual([null, null])
    expect((await listStayRegistrations(db, kept.stay.id))[0]?.rowHash).toMatch(
      /^[0-9a-f]{64}$/,
    )
  })
})

describe('registration sequences through the repo', () => {
  test('discarding the NEW batch after its UPD was done in the portal registers the guest afresh', async () => {
    const fixture = await makeStayWithGuests(A10.id)
    await planAndApply(fixture)
    const firstBatch = await exportPending(A10.id)
    const [person] = fixture.guests
    const edited: Fixture = {
      ...fixture,
      guests: [
        {
          ...person,
          identity: { ...BG_IDENTITY, documentNumber: '999999999' },
        },
      ],
    }
    const upd = await planAndApply(edited)
    expect(upd.toAdd.map((r) => r.action)).toEqual(['UPD'])
    await markDoneInPortal(db, upd.toAdd[0]?.id ?? '', LATER)
    expect((await discardBatch(db, firstBatch, LATER)).ok).toBe(true)

    const replanned = await planAndApply(edited)
    expect(replanned.toAdd.map((r) => r.action)).toEqual(['NEW'])
    expect(replanned.toVoid.map((v) => v.reason)).toEqual(['values_changed'])
    const settled = await plan(edited)
    expect([settled.toAdd, settled.toVoid]).toEqual([[], []])
    expect(settled.exportable.map((e) => e.registrationId)).toEqual([
      replanned.toAdd[0]?.id,
    ])
  })

  test('a date change that dropped a time override reports the default time on the new dates', async () => {
    const fixture = await makeStayWithGuests(A10.id)
    const overridden: Fixture = {
      ...fixture,
      stay: { ...fixture.stay, checkInTime: '12:00', checkInOverridden: true },
    }
    await planAndApply(overridden)
    await markBatchSubmitted(db, await exportPending(A10.id), LATER)
    const moved: Fixture = {
      ...fixture,
      stay: {
        ...fixture.stay,
        arrivalOn: '2027-01-11',
        departureOn: '2027-01-14',
      },
    }
    const upd = await planAndApply(moved)
    expect(upd.toAdd[0]?.snapshot).toMatchObject({
      arrivalOn: '2027-01-11',
      checkInTime: '15:00',
    })
    expect((await plan(moved)).toAdd).toEqual([])
  })

  // The override flags (migration 0006) let a removed override make a correction even when the dates are the same.
  test('a removed price override gives a UPD', async () => {
    const fixture = await makeStayWithGuests(A10.id)
    await planAndApply({
      ...fixture,
      stay: { ...fixture.stay, priceOverride: '95.00' },
    })
    await markBatchSubmitted(db, await exportPending(A10.id), LATER)
    expect((await plan(fixture)).toAdd.map((r) => r.action)).toEqual(['UPD'])
  })

  test('a planned DEL stored and read back is exportable with a current hash', async () => {
    const fixture = await makeStayWithGuests(A10.id)
    await planAndApply(fixture)
    await exportPending(A10.id)
    const cancelled: Fixture = {
      ...fixture,
      stay: { ...fixture.stay, status: 'cancelled' },
    }
    const del = await planAndApply(cancelled)
    const again = await plan(cancelled)
    expect([again.toAdd, again.toVoid]).toEqual([[], []])
    expect(again.exportable.map((e) => e.registrationId)).toEqual([
      del.toAdd[0]?.id,
    ])
    const [current] = again.exportable
    expect(
      isRowHashCurrent(del.toAdd[0]?.rowHash ?? null, current.content, KEY),
    ).toBe(true)
  })
})

describe('the id ЕСТИ shows for a reported row', () => {
  test('listBatchRegistrations gives the rows of the batches asked, oldest first', async () => {
    const fixture = await makeStayWithGuests(A10.id, [BG_IDENTITY, DE_IDENTITY])
    await planAndApply(fixture)
    const batchId = await exportPending(A10.id)
    const other = await makeStayWithGuests(A11.id, [DE_IDENTITY])
    await planAndApply(other)

    const rows = await listBatchRegistrations(db, [batchId])

    expect(rows).toHaveLength(2)
    for (const row of rows)
      expect(row).toMatchObject({ batchId, stayId: fixture.stay.id })
    expect(await listBatchRegistrations(db, [])).toEqual([])
  })

  test('stores, replaces and clears the id on a reported row', async () => {
    const fixture = await makeStayWithGuests(A10.id)
    await planAndApply(fixture)
    await exportPending(A10.id)
    const [row] = await listStayRegistrations(db, fixture.stay.id)

    expect(await setEstiRegistrationId(db, row.id, 'R-1')).toEqual({
      ok: true,
      value: { stayId: fixture.stay.id },
    })
    expect(
      (await listStayRegistrations(db, fixture.stay.id))[0]?.estiRegistrationId,
    ).toBe('R-1')
    await setEstiRegistrationId(db, row.id, null)
    expect(
      (await listStayRegistrations(db, fixture.stay.id))[0]?.estiRegistrationId,
    ).toBeNull()
  })

  test('refuses a pending row and an unknown row, and a value that is not an ЕСТИ id', async () => {
    const fixture = await makeStayWithGuests(A10.id)
    await planAndApply(fixture)
    const [row] = await listStayRegistrations(db, fixture.stay.id)

    expect(await setEstiRegistrationId(db, row.id, 'R-1')).toEqual({
      ok: false,
      error: { kind: 'not_reported' },
    })
    expect(await setEstiRegistrationId(db, randomUUID(), 'R-1')).toEqual({
      ok: false,
      error: { kind: 'not_found' },
    })
    await expect(setEstiRegistrationId(db, row.id, '=1+1')).rejects.toThrow()
  })
})
