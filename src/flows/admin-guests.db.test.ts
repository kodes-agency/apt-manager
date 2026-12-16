// The owner's "enter or edit guests" in the stay detail (decision 101's screen, architecture 7.2 step 7) against a real
// Postgres: what is stored, the audit rows (field names only, snake_case), the minor flag, and completion of a
// released check-in when the owner enters the lead guest.
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import {
  getOrCreateCheckIn,
  listGuests,
  markCheckInReleased,
} from '#/modules/check-in/index.server'
import { editGuest, enterGuest } from './admin-guests'
import { listGuestActivity } from './list-upcoming-stays'
import type { AdminGuestsDeps } from './admin-guests'
import {
  BG_LEAD,
  DE_ADULT,
  NOW,
  UNKNOWN_ID,
  auditRows,
  captureLogs,
  checkInRow,
  cipher,
  db,
  SHORT_LOCK_WAIT_MS,
  guestRows,
  holdCheckInLock,
  insertStay,
  personalValuesIn,
  resetTables,
} from './check-in-flows.test-support'
import {
  acceptCheckInHouseRules,
  confirmCheckInGuest,
  saveGuestDraft,
  submitCheckIn,
} from './submit-check-in'

const deps: AdminGuestsDeps = {
  db,
  cipher,
  now: () => NOW,
  currentHouseRulesVersion: 3,
}

beforeEach(resetTables)
afterAll(async () => {
  await resetTables()
  await db.$client.end()
})

function valueOf<T, TError>(
  result: { ok: true; value: T } | { ok: false; error: TError },
): T {
  if (!result.ok)
    throw new Error(`expected ok, got ${JSON.stringify(result.error)}`)
  return result.value
}

async function releasedStay(): Promise<string> {
  const stayId = await insertStay()
  const checkIn = await getOrCreateCheckIn(db, stayId)
  await markCheckInReleased(db, checkIn.id, { at: NOW })
  return stayId
}

async function guestReadyToSubmit(stayId: string): Promise<string> {
  const draft = valueOf(
    await saveGuestDraft(
      { stayId, isLead: true, entryMethod: 'typed', identity: BG_LEAD },
      deps,
    ),
  )
  valueOf(
    await confirmCheckInGuest(
      { stayId, guestId: draft.guest.id, identity: BG_LEAD },
      deps,
    ),
  )
  valueOf(await acceptCheckInHouseRules({ stayId, version: 3 }, deps))
  return draft.guest.id
}

async function guestCheckedIn(stayId: string): Promise<string> {
  const guestId = await guestReadyToSubmit(stayId)
  valueOf(await submitCheckIn({ stayId }, deps))
  await db.execute(sql`truncate audit_log`)
  return guestId
}

describe('enterGuest', () => {
  test('the owner enters the lead guest of a released stay: confirmed, owner entry, check-in completed by owner', async () => {
    const stayId = await releasedStay()

    const result = valueOf(
      await enterGuest({ stayId, isLead: true, identity: BG_LEAD }, deps),
    )

    expect(result).toMatchObject({
      guest: { status: 'confirmed', entryMethod: 'owner', isLead: true },
      warnings: [],
      checkInCompleted: true,
    })
    expect(await checkInRow(stayId)).toMatchObject({
      status: 'completed',
      completed_by: 'owner',
    })
    expect(await auditRows()).toEqual([
      {
        actor: 'owner',
        action: 'guest_entered',
        subjectType: 'guest',
        subjectId: result.guest.id,
        details: { guestId: result.guest.id },
      },
      {
        actor: 'owner',
        action: 'check_in_completed',
        subjectType: 'stay',
        subjectId: stayId,
        details: { guestCount: 1, checkInId: (await checkInRow(stayId))?.id },
      },
    ])
    expect(personalValuesIn(JSON.stringify(await guestRows(stayId)))).toEqual(
      [],
    )
  })

  test('an owner finishing a guest draft is never reported as a guest submission', async () => {
    const stayId = await insertStay()
    await guestReadyToSubmit(stayId)
    expect(
      valueOf(
        await enterGuest({ stayId, isLead: false, identity: DE_ADULT }, deps),
      ).checkInCompleted,
    ).toBe(true)
    expect((await checkInRow(stayId))?.completed_by).toBe('owner')
    expect(
      (await auditRows()).filter((a) => a.action === 'check_in_completed'),
    ).toMatchObject([{ actor: 'owner', subjectId: stayId }])
    expect(await listGuestActivity(db, NOW, 1)).toEqual([])
  })

  test('a guest finishing an owner-entered lead is reported once, with the right actor', async () => {
    const stayId = await insertStay()
    valueOf(await enterGuest({ stayId, isLead: true, identity: BG_LEAD }, deps))
    valueOf(await acceptCheckInHouseRules({ stayId, version: 3 }, deps))
    expect(valueOf(await submitCheckIn({ stayId }, deps)).newlyCompleted).toBe(
      true,
    )
    valueOf(
      await enterGuest({ stayId, isLead: false, identity: DE_ADULT }, deps),
    )
    expect((await checkInRow(stayId))?.completed_by).toBe('guest')
    expect(
      (await auditRows()).filter((a) => a.action === 'check_in_completed'),
    ).toMatchObject([{ actor: 'guest', subjectId: stayId }])
    expect(await listGuestActivity(db, NOW, 1)).toMatchObject([
      { stayId, kind: 'completed' },
    ])
  })

  test('releasing access after owner entry never waives acceptance for a guest submission', async () => {
    const stayId = await insertStay()
    valueOf(await enterGuest({ stayId, isLead: true, identity: BG_LEAD }, deps))
    const checkIn = await getOrCreateCheckIn(db, stayId)
    await markCheckInReleased(db, checkIn.id, { at: NOW })
    const newer = { ...deps, currentHouseRulesVersion: 4 }
    expect(await submitCheckIn({ stayId }, deps)).toMatchObject({
      ok: false,
      error: { kind: 'blocked', blockers: ['house_rules_not_accepted'] },
    })
    valueOf(await acceptCheckInHouseRules({ stayId, version: 3 }, deps))
    expect(await submitCheckIn({ stayId }, newer)).toMatchObject({
      ok: false,
      error: { kind: 'blocked', blockers: ['house_rules_outdated'] },
    })
    expect((await checkInRow(stayId))?.status).toBe('released')
    expect(
      (await auditRows()).filter((a) => a.action === 'check_in_completed'),
    ).toEqual([])
    expect(await listGuestActivity(db, NOW, 1)).toEqual([])
    valueOf(await acceptCheckInHouseRules({ stayId, version: 4 }, newer))
    expect(valueOf(await submitCheckIn({ stayId }, newer)).newlyCompleted).toBe(
      true,
    )
    expect(await listGuestActivity(db, NOW, 1)).toMatchObject([
      { stayId, kind: 'completed' },
    ])
  })

  test('a lead entered on a not-started check-in still waits for the house rules', async () => {
    const stayId = await insertStay()

    const result = valueOf(
      await enterGuest({ stayId, isLead: true, identity: BG_LEAD }, deps),
    )

    expect(result.checkInCompleted).toBe(false)
    expect((await checkInRow(stayId))?.status).toBe('not_started')
  })

  test('a stay registered directly in the portal must be reopened before entering any guests', async () => {
    const stayId = await insertStay()
    await db.execute(
      sql`update stay set esti_portal_confirmed_at = now() where id = ${stayId}`,
    )
    expect(
      await enterGuest({ stayId, isLead: true, identity: BG_LEAD }, deps),
    ).toMatchObject({ ok: false, error: { kind: 'already_in_portal' } })
    expect(await guestRows(stayId)).toHaveLength(0)
    expect(await checkInRow(stayId)).toBeUndefined()
  })

  test('a second lead, invalid data, a purged and an unknown stay are refused without a write', async () => {
    const stayId = await releasedStay()
    const purged = await insertStay()
    await db.execute(
      sql`update stay set purged_at = now() where id = ${purged}`,
    )
    await enterGuest({ stayId, isLead: true, identity: BG_LEAD }, deps)
    await db.execute(sql`truncate audit_log`)

    const results = [
      await enterGuest({ stayId, isLead: true, identity: DE_ADULT }, deps),
      await enterGuest(
        { stayId, isLead: false, identity: { ...DE_ADULT, sex: 'X' } },
        deps,
      ),
      await enterGuest(
        { stayId: purged, isLead: true, identity: BG_LEAD },
        deps,
      ),
      await enterGuest(
        { stayId: UNKNOWN_ID, isLead: true, identity: BG_LEAD },
        deps,
      ),
    ]

    expect(results.map((r) => (r.ok ? 'ok' : r.error))).toEqual([
      { kind: 'lead_exists' },
      { kind: 'invalid', issues: [{ field: 'sex', code: 'sex_invalid' }] },
      { kind: 'stay_purged' },
      { kind: 'stay_not_found' },
    ])
    expect(await guestRows(stayId)).toHaveLength(1)
    expect(await auditRows()).toEqual([])
  })
})

describe('a stay whose check-in is being written elsewhere', () => {
  test('entering or editing a guest answers busy once the lock wait runs out, and writes nothing', async () => {
    const stayId = await releasedStay()
    const lock = await holdCheckInLock(stayId)
    const shortWait = { ...deps, lockWaitMs: SHORT_LOCK_WAIT_MS }
    try {
      const entered = await enterGuest(
        { stayId, isLead: true, identity: BG_LEAD },
        shortWait,
      )
      const edited = await editGuest(
        { stayId, guestId: UNKNOWN_ID, identity: BG_LEAD },
        shortWait,
      )
      expect(entered).toEqual({ ok: false, error: { kind: 'busy' } })
      expect(edited).toEqual({ ok: false, error: { kind: 'busy' } })
    } finally {
      await lock.release()
    }
    expect(await guestRows(stayId)).toEqual([])
  })
})

describe('editGuest', () => {
  test('audits the changed field names in snake_case, never the values', async () => {
    const stayId = await insertStay({
      arrivalOn: '2027-01-10',
      departureOn: '2027-01-15',
    })
    const leadId = await guestCheckedIn(stayId)

    const result = valueOf(
      await editGuest(
        {
          stayId,
          guestId: leadId,
          identity: { ...BG_LEAD, documentNumber: 'BB7654321' },
          arrivalOn: '2027-01-11',
        },
        deps,
      ),
    )

    expect(result.changedFields).toEqual(['document_number', 'arrival_on'])
    expect(result.guest).toMatchObject({
      status: 'confirmed',
      entryMethod: 'typed',
      arrivalOn: '2027-01-11',
    })
    expect(
      (await listGuests(db, cipher, stayId))[0]?.identity?.documentNumber,
    ).toBe('BB7654321')
    const audit = await auditRows()
    expect(audit).toEqual([
      {
        actor: 'owner',
        action: 'guest_edited',
        subjectType: 'guest',
        subjectId: leadId,
        details: { guestId: leadId, fields: ['document_number', 'arrival_on'] },
      },
    ])
    expect(JSON.stringify(audit)).not.toContain('BB7654321')
  })

  test('the owner records a document that prints no date of issue instead of a date', async () => {
    const stayId = await insertStay()
    const leadId = await guestCheckedIn(stayId)
    const { documentIssuedOn: _issuedOn, ...withoutDate } = BG_LEAD

    const refused = await editGuest(
      { stayId, guestId: leadId, identity: withoutDate },
      deps,
    )
    valueOf(
      await editGuest(
        {
          stayId,
          guestId: leadId,
          identity: { ...withoutDate, issueDateNotPrinted: 'yes' },
        },
        deps,
      ),
    )

    expect(refused.ok).toBe(false)
    const stored = (await listGuests(db, cipher, stayId))[0]?.identity
    expect(stored?.documentIssuedOn).toBeUndefined()
    expect(stored?.issueDateNotPrinted).toBe('yes')
  })

  test('an edit that changes nothing writes nothing', async () => {
    const stayId = await insertStay()
    const leadId = await guestCheckedIn(stayId)
    const before = await guestRows(stayId)

    const result = valueOf(
      await editGuest({ stayId, guestId: leadId, identity: BG_LEAD }, deps),
    )

    expect(result.changedFields).toEqual([])
    expect(await guestRows(stayId)).toEqual(before)
    expect(await auditRows()).toEqual([])
  })

  test('a birth-date fix that makes the guest a minor updates the stored flag', async () => {
    const stayId = await insertStay()
    const leadId = await guestCheckedIn(stayId)
    const child = { ...DE_ADULT, birthDate: '2015-03-03' }
    const draft = valueOf(
      await saveGuestDraft(
        { stayId, entryMethod: 'typed', identity: DE_ADULT },
        deps,
      ),
    )
    await confirmCheckInGuest(
      { stayId, guestId: draft.guest.id, identity: DE_ADULT },
      deps,
    )

    const result = valueOf(
      await editGuest(
        { stayId, guestId: draft.guest.id, identity: child },
        deps,
      ),
    )

    expect(result.changedFields).toEqual(['birth_date'])
    expect((await guestRows(stayId)).map((r) => [r.id, r.is_minor])).toEqual([
      [leadId, false],
      [draft.guest.id, true],
    ])
  })

  test("the owner completes a guest's draft: confirmed, owner entry, audited as entered", async () => {
    const stayId = await releasedStay()
    const draft = valueOf(
      await saveGuestDraft(
        {
          stayId,
          isLead: true,
          entryMethod: 'typed',
          identity: { citizenship: 'BG' },
        },
        deps,
      ),
    )

    const result = valueOf(
      await editGuest(
        { stayId, guestId: draft.guest.id, identity: BG_LEAD },
        deps,
      ),
    )

    expect(result.guest).toMatchObject({
      status: 'confirmed',
      entryMethod: 'owner',
    })
    expect(result.checkInCompleted).toBe(true)
    expect((await auditRows()).map((r) => r.action)).toEqual([
      'guest_entered',
      'check_in_completed',
    ])
  })

  test('invalid edits, purged guests and guests of another stay are refused', async () => {
    const stayId = await insertStay()
    const otherStay = await insertStay()
    const leadId = await guestCheckedIn(stayId)
    const otherLead = await guestCheckedIn(otherStay)
    await db.execute(
      sql`update guest set identity_enc = null, purged_at = now() where id = ${otherLead}`,
    )

    const results = [
      await editGuest(
        { stayId, guestId: leadId, identity: { ...BG_LEAD, egn: '123' } },
        deps,
      ),
      await editGuest(
        {
          stayId,
          guestId: leadId,
          identity: BG_LEAD,
          departureOn: '2027-01-30',
        },
        deps,
      ),
      await editGuest(
        { stayId: otherStay, guestId: otherLead, identity: BG_LEAD },
        deps,
      ),
      await editGuest({ stayId, guestId: otherLead, identity: BG_LEAD }, deps),
    ]

    expect(results.map((r) => (r.ok ? 'ok' : r.error))).toEqual([
      { kind: 'invalid', issues: [{ field: 'egn', code: 'egn_invalid' }] },
      {
        kind: 'invalid',
        issues: [{ field: 'departureOn', code: 'departure_after_stay' }],
      },
      { kind: 'guest_purged' },
      { kind: 'guest_not_found' },
    ])
    expect((await listGuests(db, cipher, stayId))[0]?.identity?.egn).toBe(
      BG_LEAD.egn,
    )
    expect(await auditRows()).toEqual([])
  })
})

test('no personal value reaches stdout or stderr while the owner enters and edits', async () => {
  const stayId = await releasedStay()
  const logs = await captureLogs(async () => {
    const entered = valueOf(
      await enterGuest({ stayId, isLead: true, identity: BG_LEAD }, deps),
    )
    await editGuest(
      {
        stayId,
        guestId: entered.guest.id,
        identity: { ...BG_LEAD, lastName: 'Иванова' },
      },
      deps,
    )
    await enterGuest({ stayId, isLead: false, identity: DE_ADULT }, deps)
  })

  expect(logs).toContain('guest_edited')
  expect(personalValuesIn(logs)).toEqual([])
})
