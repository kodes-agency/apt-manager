// "Erase guest data now" (decision 101, architecture 7.6) against a real Postgres. During retention the ID fields the
// ЕСТИ register duty needs stay and only the rest goes (house-rules records, problem-report texts); once
// retention is over (or a cancelled stay's grace, decision 102) the stay is purged in full. Always audited.
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { listGuests } from '#/modules/check-in/index.server'
import {
  BG_LEAD,
  DE_ADULT,
  NOW,
  UNKNOWN_ID,
  auditRows,
  captureLogs,
  checkInRow,
  cipher,
  daysAfter,
  db,
  guestRows,
  insertRegistration,
  insertStay,
  SHORT_LOCK_WAIT_MS,
  holdCheckInLock,
  personalValuesIn,
  rawRows,
  resetTables,
  stayRow,
} from './check-in-flows.test-support'
import { eraseGuestData } from './erase-guest-data'
import type { EraseGuestDataDeps } from './erase-guest-data'
import {
  acceptCheckInHouseRules,
  confirmCheckInGuest,
  saveGuestDraft,
  submitCheckIn,
} from './submit-check-in'

const RETENTION = { idDays: 732, cancelledGraceDays: 7 }
const depsAt = (now: Date): EraseGuestDataDeps => ({
  db,
  cipher,
  now: () => now,
  retention: RETENTION,
})
const checkInDeps = { db, cipher, now: () => NOW, currentHouseRulesVersion: 3 }

beforeEach(resetTables)
afterAll(async () => {
  await resetTables()
  await db.$client.end()
})

async function checkedIn(stayId: string): Promise<string> {
  const lead = await saveGuestDraft(
    { stayId, isLead: true, entryMethod: 'typed', identity: BG_LEAD },
    checkInDeps,
  )
  if (!lead.ok) throw new Error('seed failed')
  await confirmCheckInGuest(
    { stayId, guestId: lead.value.guest.id, identity: BG_LEAD },
    checkInDeps,
  )
  await saveGuestDraft(
    { stayId, entryMethod: 'typed', identity: DE_ADULT },
    checkInDeps,
  )
  await acceptCheckInHouseRules({ stayId, version: 3 }, checkInDeps)
  await submitCheckIn({ stayId }, checkInDeps)
  await db.execute(sql`truncate audit_log`)
  return lead.value.guest.id
}

async function insertProblemReport(stayId: string): Promise<string> {
  const id = crypto.randomUUID()
  await db.execute(sql`
    insert into problem_report (id, stay_id, client_id, category, message, owner_note)
    values (${id}, ${stayId}, ${crypto.randomUUID()}, 'water', 'Tap drips', 'Washer ordered')`)
  return id
}

const problemText = async (id: string) =>
  (
    await rawRows(
      sql`select message, owner_note, purged_at is not null as purged from problem_report where id = ${id}`,
    )
  ).at(0)

describe('eraseGuestData', () => {
  test('during retention: ID fields, lead name and row hash stay; only the house-rules record goes', async () => {
    const stayId = await insertStay()
    const leadId = await checkedIn(stayId)
    await insertRegistration(stayId, leadId, 'submitted')
    const reportId = await insertProblemReport(stayId)
    const otherStay = await insertStay()
    const otherReport = await insertProblemReport(otherStay)
    const guestsBefore = await guestRows(stayId)

    const result = await eraseGuestData({ stayId }, depsAt(daysAfter(NOW, 5)))

    expect(result).toEqual({
      ok: true,
      value: {
        stage: 'during_retention',
        houseRulesCleared: 1,
        guestsErased: 0,
        rowHashesCleared: 0,
        problemReportsCleared: 1,
      },
    })
    expect(await problemText(reportId)).toEqual({
      message: null,
      owner_note: null,
      purged: true,
    })
    expect((await problemText(otherReport))?.message).toBe('Tap drips')
    expect(await guestRows(stayId)).toEqual(guestsBefore)
    expect(
      (await listGuests(db, cipher, stayId)).map((g) => g.identity?.lastName),
    ).toEqual(['Иванов', 'Brandtner'])
    expect((await stayRow(stayId))?.lead_name_enc).not.toBeNull()
    expect((await stayRow(stayId))?.purged_at).toBeNull()
    expect(
      await rawRows(
        sql`select row_hash from registration where stay_id = ${stayId}`,
      ),
    ).toEqual([{ row_hash: 'h'.repeat(64) }])
    expect(await checkInRow(stayId)).toMatchObject({
      status: 'completed',
      house_rules_version: null,
      house_rules_accepted_at: null,
    })
    expect(await auditRows()).toEqual([
      {
        actor: 'owner',
        action: 'guest_data_erased',
        subjectType: 'stay',
        subjectId: stayId,
        details: { scope: 'owner_request', guestCount: 0 },
      },
    ])
  })

  test('after retention: the stay is purged in full at once', async () => {
    const stayId = await insertStay()
    const leadId = await checkedIn(stayId)
    await insertRegistration(stayId, leadId, 'submitted')

    const result = await eraseGuestData(
      { stayId },
      depsAt(new Date('2029-01-13T10:00:00Z')),
    )

    expect(result).toEqual({
      ok: true,
      value: {
        stage: 'after_retention',
        houseRulesCleared: 1,
        guestsErased: 2,
        rowHashesCleared: 1,
        problemReportsCleared: 0,
      },
    })
    expect((await guestRows(stayId)).map((g) => g.identity_enc)).toEqual([
      null,
      null,
    ])
    expect(await stayRow(stayId)).toMatchObject({ lead_name_enc: null })
    expect((await stayRow(stayId))?.purged_at).not.toBeNull()
    expect((await auditRows()).map((r) => r.details)).toEqual([
      { scope: 'owner_request', guestCount: 2 },
    ])
  })

  test('a cancelled stay with nothing reported is purged once its grace is over; with a report it is not', async () => {
    const cancelledAt = new Date('2027-01-02T10:00:00Z')
    const unreported = await insertStay()
    const reported = await insertStay()
    await checkedIn(unreported)
    const reportedLead = await checkedIn(reported)
    await insertRegistration(reported, reportedLead, 'done_in_portal')
    await db.execute(
      sql`update stay set status = 'cancelled', cancelled_at = ${cancelledAt.toISOString()} where id in (${unreported}, ${reported})`,
    )

    const results = await Promise.all(
      [unreported, reported].map((stayId) =>
        eraseGuestData({ stayId }, depsAt(daysAfter(cancelledAt, 8))),
      ),
    )

    expect(results.map((r) => r.ok && r.value.stage)).toEqual([
      'after_retention',
      'during_retention',
    ])
    expect((await guestRows(reported))[0]?.identity_enc).not.toBeNull()
  })

  test('an unknown stay is refused and nothing is audited', async () => {
    expect(await eraseGuestData({ stayId: UNKNOWN_ID }, depsAt(NOW))).toEqual({
      ok: false,
      error: 'stay_not_found',
    })
    expect(await auditRows()).toEqual([])
  })

  test('no personal value reaches stdout or stderr', async () => {
    const stayId = await insertStay()
    await checkedIn(stayId)

    const logs = await captureLogs(async () => {
      await eraseGuestData({ stayId }, depsAt(NOW))
      await eraseGuestData({ stayId }, depsAt(new Date('2029-02-01T00:00:00Z')))
    })

    expect(logs).toContain('guest_data_erased')
    expect(personalValuesIn(logs)).toEqual([])
  })
})

test('a stay whose check-in is being written elsewhere answers busy once the lock wait runs out', async () => {
  const stayId = await insertStay()
  const lock = await holdCheckInLock(stayId)
  try {
    const result = await eraseGuestData(
      { stayId },
      { ...depsAt(NOW), lockWaitMs: SHORT_LOCK_WAIT_MS },
    )
    expect(result).toEqual({ ok: false, error: 'busy' })
  } finally {
    await lock.release()
  }
})
