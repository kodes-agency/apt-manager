// The owner's ЕСТИ batch actions against a real Postgres: mark submitted and discard (each audited, each refused on
// a closed batch), the corrections-due list (empty when the CSV carries corrections) and "done in portal", which
// refuses a correction the stay no longer asks for.
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { updateGuest } from '#/modules/check-in/index.server'
import {
  discardEstiBatch,
  listCorrectionsDue,
  markCorrectionDone,
  markEstiBatchSubmitted,
  planEstiPage,
  setEstiRegistrationIdByOwner,
} from './esti-batch-admin'
import {
  A10_ID,
  A10_PLACE,
  ANNA,
  ARRIVAL_EVENING,
  IVAN,
  NEXT_EVENING,
  addConfirmedGuest,
  auditActions,
  cipher,
  db,
  exportDepsAt,
  insertStay,
  planDepsAt,
  resetTables,
  rowsOf,
  setStay,
} from './esti-flows.test-support'
import {
  waitForAdvisoryLockWaiter,
  waitForLockWaiter,
} from '../../test/support/advisory-waiters'
import { eraseGuestData } from './erase-guest-data'
import { exportEsti } from './export-esti'
import { lockRegistrations } from './plan-registrations'

beforeEach(resetTables)
afterAll(async () => {
  // Leave nothing behind for the next file.
  await resetTables()
  await db.$client.end()
})

const UNKNOWN_ID = '019b0000-0000-7000-8000-0000000000dd'

/** An A10 stay with Ivan and Anna, exported; returns the stay and batch ids. */
async function exportedStay(): Promise<{
  readonly stayId: string
  readonly batchId: string
}> {
  const stayId = await insertStay()
  await addConfirmedGuest(stayId, IVAN)
  await addConfirmedGuest(stayId, ANNA)
  const result = await exportEsti(
    { apartmentId: A10_ID },
    exportDepsAt(ARRIVAL_EVENING),
  )
  if (!result.ok) throw new Error(`export failed: ${result.error.kind}`)
  return { stayId, batchId: result.value.batchId }
}

const adminDeps = { db, cipher, now: () => NEXT_EVENING }

describe('mark submitted and discard', () => {
  test('mark submitted turns the rows submitted, once', async () => {
    const { stayId, batchId } = await exportedStay()

    const submitted = await markEstiBatchSubmitted({ batchId }, adminDeps)

    expect(submitted).toMatchObject({
      ok: true,
      value: { id: batchId, rowCount: 2, submittedAt: NEXT_EVENING },
    })
    expect((await rowsOf(stayId)).map((r) => r.status)).toEqual([
      'submitted',
      'submitted',
    ])
    expect(await markEstiBatchSubmitted({ batchId }, adminDeps)).toEqual({
      ok: false,
      error: { kind: 'already_submitted' },
    })
    expect(await discardEstiBatch({ batchId }, adminDeps)).toEqual({
      ok: false,
      error: { kind: 'already_submitted' },
    })
    expect(await auditActions()).toEqual([
      'esti_exported',
      'esti_batch_marked_submitted',
    ])
  })

  test('a discarded batch cannot be submitted; an unknown batch is not found', async () => {
    const { batchId } = await exportedStay()

    expect((await discardEstiBatch({ batchId }, adminDeps)).ok).toBe(true)

    expect(await markEstiBatchSubmitted({ batchId }, adminDeps)).toEqual({
      ok: false,
      error: { kind: 'discarded' },
    })
    expect(
      await markEstiBatchSubmitted({ batchId: UNKNOWN_ID }, adminDeps),
    ).toEqual({ ok: false, error: { kind: 'not_found' } })
    expect(await auditActions()).toEqual([
      'esti_exported',
      'esti_batch_discarded',
    ])
  })
})

/** An exported and submitted stay whose departure then moved: two UPD corrections due. */
async function stayWithCorrections(): Promise<string> {
  const { stayId, batchId } = await exportedStay()
  await markEstiBatchSubmitted({ batchId }, adminDeps)
  await setStay(stayId, { departureOn: '2027-01-13' })
  return stayId
}

const listDeps = (correctionsInCsv: boolean) => ({
  ...planDepsAt(NEXT_EVENING),
  correctionsInCsv,
})

describe('corrections due', () => {
  test('lists the UPD rows with what they report, and nothing when the CSV carries them', async () => {
    const stayId = await stayWithCorrections()

    const due = await listCorrectionsDue(listDeps(false))

    expect(due).toHaveLength(2)
    for (const item of due)
      expect(item).toMatchObject({
        stayId,
        apartmentId: A10_ID,
        placeUin: A10_PLACE,
        action: 'UPD',
        snapshot: { departureOn: '2027-01-13', checkOutTime: '11:00' },
      })
    expect(await listCorrectionsDue(listDeps(true))).toEqual([])
  })

  test('done in portal marks one correction done and audits it', async () => {
    const stayId = await stayWithCorrections()
    const [first, second] = await listCorrectionsDue(listDeps(false))

    const done = await markCorrectionDone(
      { stayId, registrationId: first.registrationId },
      planDepsAt(NEXT_EVENING),
    )

    expect(done).toEqual({ ok: true, value: undefined })
    const rows = await rowsOf(stayId)
    expect(rows.find((r) => r.id === first.registrationId)).toMatchObject({
      status: 'done_in_portal',
      doneAt: NEXT_EVENING,
    })
    expect(
      (await listCorrectionsDue(listDeps(false))).map((d) => d.registrationId),
    ).toEqual([second.registrationId])
    const audited = await db.execute(
      sql`select subject_type, subject_id, details from audit_log where action = 'esti_correction_done'`,
    )
    expect(audited.rows).toEqual([
      {
        subject_type: 'registration',
        subject_id: first.registrationId,
        details: { stayId },
      },
    ])
    expect(
      await markCorrectionDone(
        { stayId, registrationId: first.registrationId },
        planDepsAt(NEXT_EVENING),
      ),
    ).toEqual({ ok: false, error: { kind: 'not_a_pending_correction' } })
  })

  test('a correction the stay no longer asks for is refused as out of date', async () => {
    const stayId = await stayWithCorrections()
    const [first] = await listCorrectionsDue(listDeps(false))
    await setStay(stayId, { departureOn: '2027-01-14' })

    const stale = await markCorrectionDone(
      { stayId, registrationId: first.registrationId },
      planDepsAt(NEXT_EVENING),
    )

    expect(stale).toEqual({ ok: false, error: { kind: 'out_of_date' } })
    const rows = await rowsOf(stayId)
    expect(rows.find((r) => r.id === first.registrationId)?.status).toBe('void')
    const fresh = await listCorrectionsDue(listDeps(false))
    expect(fresh.map((d) => d.snapshot?.departureOn)).toEqual([
      '2027-01-14',
      '2027-01-14',
    ])
    expect(await auditActions()).not.toContain('esti_correction_done')
  })

  test('a NEW row or an unknown row is not a correction', async () => {
    const stayId = await insertStay()
    await addConfirmedGuest(stayId, IVAN)
    await listCorrectionsDue(listDeps(false))
    const [row] = await rowsOf(stayId)

    expect(
      await markCorrectionDone(
        { stayId, registrationId: row.id },
        planDepsAt(NEXT_EVENING),
      ),
    ).toEqual({ ok: false, error: { kind: 'not_a_pending_correction' } })
    expect(
      await markCorrectionDone(
        { stayId, registrationId: UNKNOWN_ID },
        planDepsAt(NEXT_EVENING),
      ),
    ).toEqual({ ok: false, error: { kind: 'not_found' } })
  })
})

describe('planEstiPage', () => {
  test('always plans, also when the CSV carries corrections, and names the rows the plan can export', async () => {
    const stayId = await insertStay()
    await addConfirmedGuest(stayId, IVAN)

    const planned = await planEstiPage(listDeps(true))

    if (!planned.ok) throw new Error('busy')
    const rows = await rowsOf(stayId)
    expect(rows).toHaveLength(1)
    expect(planned.value.exportableIds).toEqual([rows[0]?.id])
    expect(planned.value.pending.map((r) => r.id)).toEqual([rows[0]?.id])
    expect(planned.value.corrections).toEqual([])
  })

  test('a correction names the changed fields of its entry, never a value', async () => {
    await stayWithCorrections()

    const planned = await planEstiPage(listDeps(false))

    if (!planned.ok) throw new Error('busy')
    expect(planned.value.corrections).toHaveLength(2)
    for (const item of planned.value.corrections)
      expect(item.changedFields).toEqual(['departure_on'])
  })

  test("an edit of the guest's ID data is named as such, and a DEL names no field", async () => {
    const { stayId, batchId } = await exportedStay()
    await markEstiBatchSubmitted({ batchId }, adminDeps)
    const ivan = (await rowsOf(stayId))[0]
    await updateGuest(
      db,
      cipher,
      { stayId, guestId: ivan.guestId },
      { identity: { ...IVAN, documentNumber: '123123123' } },
    )

    const edited = await planEstiPage(listDeps(false))

    if (!edited.ok) throw new Error('busy')
    expect(edited.value.corrections.map((c) => c.changedFields)).toEqual([
      ['guest_details'],
    ])
    await setStay(stayId, { cancelled: true })
    const cancelled = await planEstiPage(listDeps(false))
    if (!cancelled.ok) throw new Error('busy')
    for (const item of cancelled.value.corrections) {
      expect(item.action).toBe('DEL')
      expect(item.changedFields).toEqual([])
    }
  })

  test('a floor change after the export is named Floor, not the guest details', async () => {
    const { batchId } = await exportedStay()
    await markEstiBatchSubmitted({ batchId }, adminDeps)
    await db.execute(sql`update apartment set floor = 4 where id = ${A10_ID}`)
    // The owner's floor edit, as the settings flow audits it (field name only), a day after the export.
    await db.execute(sql`
      insert into audit_log (id, at, actor, action, subject_type, subject_id, details)
      values (${UNKNOWN_ID}, ${'2027-01-11T10:00:00Z'}, 'owner', 'apartment_changed', 'apartment', ${A10_ID},
        ${JSON.stringify({ apartmentId: A10_ID, fields: ['floor'] })}::jsonb)`)

    const planned = await planEstiPage(listDeps(false))

    if (!planned.ok) throw new Error('busy')
    expect(planned.value.corrections.map((c) => c.changedFields)).toEqual([
      ['floor'],
      ['floor'],
    ])
  })

  test('a floor change from before the export does not name Floor', async () => {
    const stayId = await insertStay()
    await addConfirmedGuest(stayId, IVAN)
    await db.execute(sql`
      insert into audit_log (id, at, actor, action, subject_type, subject_id, details)
      values (${UNKNOWN_ID}, ${'2027-01-01T10:00:00Z'}, 'owner', 'apartment_changed', 'apartment', ${A10_ID},
        ${JSON.stringify({ apartmentId: A10_ID, fields: ['floor'] })}::jsonb)`)
    const exported = await exportEsti(
      { apartmentId: A10_ID },
      exportDepsAt(ARRIVAL_EVENING),
    )
    if (!exported.ok) throw new Error('export failed')
    await markEstiBatchSubmitted({ batchId: exported.value.batchId }, adminDeps)
    const ivan = (await rowsOf(stayId))[0]
    await updateGuest(
      db,
      cipher,
      { stayId, guestId: ivan.guestId },
      { identity: { ...IVAN, documentNumber: '123123123' } },
    )

    const planned = await planEstiPage(listDeps(false))

    if (!planned.ok) throw new Error('busy')
    expect(planned.value.corrections.map((c) => c.changedFields)).toEqual([
      ['guest_details'],
    ])
  })

  test('a correction carries the ЕСТИ id the owner stored on its entry', async () => {
    const { stayId, batchId } = await exportedStay()
    await markEstiBatchSubmitted({ batchId }, adminDeps)
    const [first] = await rowsOf(stayId)
    await setEstiRegistrationIdByOwner(
      { registrationId: first.id, value: 'R-77' },
      adminDeps,
    )
    await setStay(stayId, { departureOn: '2027-01-13' })

    const planned = await planEstiPage(listDeps(false))

    if (!planned.ok) throw new Error('busy')
    const ids = planned.value.corrections.map((c) =>
      c.guestId === first.guestId ? c.estiRegistrationId : 'other',
    )
    expect(ids.sort()).toEqual(['R-77', 'other'])
  })

  test('answers busy when the registration lock stays taken', async () => {
    let release = (): void => undefined
    let taken = (): void => undefined
    const isTaken = new Promise<void>((resolve) => {
      taken = resolve
    })
    const holder = db.transaction(async (tx) => {
      await lockRegistrations(tx)
      taken()
      await new Promise<void>((resolve) => {
        release = resolve
      })
    })
    await isTaken

    const planned = await planEstiPage({
      ...listDeps(false),
      lockWaitMs: 200,
    }).finally(() => release())
    await holder
    expect(planned).toEqual({ ok: false, error: 'busy' })
  })
})

describe('setEstiRegistrationIdByOwner', () => {
  test('stores the id on a reported row with one audit row that holds no id', async () => {
    const { stayId } = await exportedStay()
    const [row] = await rowsOf(stayId)

    const result = await setEstiRegistrationIdByOwner(
      { registrationId: row.id, value: ' R-2027/1 ' },
      adminDeps,
    )

    expect(result).toEqual({ ok: true, value: undefined })
    expect((await rowsOf(stayId))[0]?.estiRegistrationId).toBe('R-2027/1')
    const audited = await db.execute(
      sql`select subject_type, subject_id, details from audit_log where action = 'esti_registration_id_set'`,
    )
    expect(audited.rows).toEqual([
      { subject_type: 'registration', subject_id: row.id, details: {} },
    ])
  })

  test('refuses an invalid value, a pending row and an unknown row, and audits nothing', async () => {
    const stayId = await insertStay()
    await addConfirmedGuest(stayId, IVAN)
    await planEstiPage(listDeps(false))
    const [pending] = await rowsOf(stayId)
    const set = (registrationId: string, value: string) =>
      setEstiRegistrationIdByOwner({ registrationId, value }, adminDeps)

    expect(await set(pending.id, '=HYPERLINK()')).toEqual({
      ok: false,
      error: { kind: 'invalid' },
    })
    expect(await set(pending.id, 'R-1')).toEqual({
      ok: false,
      error: { kind: 'not_reported' },
    })
    expect(await set(UNKNOWN_ID, 'R-1')).toEqual({
      ok: false,
      error: { kind: 'not_found' },
    })
    expect(await auditActions()).not.toContain('esti_registration_id_set')
  })

  test('refuses a row of a purged stay: the purge has cleared its id and does not come back to it', async () => {
    const { stayId } = await exportedStay()
    const [row] = await rowsOf(stayId)
    await db.execute(
      sql`update stay set purged_at = ${NEXT_EVENING.toISOString()} where id = ${stayId}`,
    )

    const result = await setEstiRegistrationIdByOwner(
      { registrationId: row.id, value: 'R-1' },
      adminDeps,
    )

    expect(result).toEqual({ ok: false, error: { kind: 'stay_purged' } })
    expect((await rowsOf(stayId))[0]?.estiRegistrationId).toBeNull()
    expect(await auditActions()).not.toContain('esti_registration_id_set')
  })

  // The erase writes the guest rows, then the registration rows, then the stay row; a store that locked the stay row
  // before its registration row could meet it in the opposite order. The store waits on the check-in lock instead.
  test('waits for an erase of the same stay in flight, then refuses: the stay is purged', async () => {
    const { stayId } = await exportedStay()
    const [row] = await rowsOf(stayId)
    const blocker = holdGuestRows(stayId)
    await blocker.held
    const erasing = eraseGuestData(
      { stayId },
      {
        db,
        cipher,
        now: () => AFTER_RETENTION,
        retention: { idDays: 732, cancelledGraceDays: 7 },
      },
    )
    await waitForLockWaiter(db, 'a guest row')

    const storing = setEstiRegistrationIdByOwner(
      { registrationId: row.id, value: 'R-1' },
      adminDeps,
    )
    try {
      await waitForAdvisoryLockWaiter(db, 'the check-in lock')
    } finally {
      await blocker.release()
    }

    expect(await erasing).toMatchObject({
      ok: true,
      value: { stage: 'after_retention' },
    })
    expect(await storing).toEqual({
      ok: false,
      error: { kind: 'stay_purged' },
    })
    expect((await rowsOf(stayId))[0]?.estiRegistrationId).toBeNull()
  })
})

const AFTER_RETENTION = new Date('2029-02-01T10:00:00Z')

/** Holds the stay's guest rows in its own transaction, so an erase stops after its check-in lock. */
function holdGuestRows(stayId: string): {
  readonly held: Promise<void>
  readonly release: () => Promise<void>
} {
  let open: () => void = () => undefined
  const mayFinish = new Promise<void>((resolve) => {
    open = resolve
  })
  let isHeld: () => void = () => undefined
  const held = new Promise<void>((resolve) => {
    isHeld = resolve
  })
  const holder = db.transaction(async (tx) => {
    await tx.execute(
      sql`select id from guest where stay_id = ${stayId} for update`,
    )
    isHeld()
    await mayFinish
  })
  return {
    held,
    release: async () => {
      open()
      await holder
    },
  }
}
