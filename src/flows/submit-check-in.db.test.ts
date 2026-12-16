// The guest-side check-in steps against a real Postgres: start, save each guest as a draft (decision 92), confirm it,
// accept the house rules, confirm the privacy notice and submit. Checks what is stored (encrypted, never plain), what
// comes back (codes, never values) and what is audited. Saving, validation and later-added guests are in
// submit-check-in-guests.db.test.ts and submit-check-in-validation.db.test.ts.
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import {
  BG_LEAD,
  DE_ADULT,
  NOW,
  UNKNOWN_ID,
  SHORT_LOCK_WAIT_MS,
  auditRows,
  checkInRow,
  db,
  guestRows,
  holdCheckInLock,
  insertStay,
  rawRows,
  resetTables,
} from './check-in-flows.test-support'
import {
  acceptCheckInHouseRules,
  confirmCheckInGuest,
  confirmCheckInPrivacy,
  readGuestDraft,
  saveGuestDraft,
  startCheckIn,
  submitCheckIn,
} from './submit-check-in'
import { deps, valueOf, addLead } from './submit-check-in.test-support'

beforeEach(resetTables)
afterAll(async () => {
  await resetTables()
  await db.$client.end()
})

describe('a full check-in', () => {
  test('lead guest saved, confirmed, house rules accepted, privacy confirmed, submitted', async () => {
    const stayId = await insertStay()

    const started = valueOf(await startCheckIn({ stayId, locale: 'bg' }, deps))
    expect(started).toMatchObject({
      status: 'not_started',
      locale: 'bg',
      guests: [],
    })

    const draft = valueOf(
      await saveGuestDraft(
        {
          stayId,
          isLead: true,
          entryMethod: 'scanned',
          identity: { citizenship: 'BG', firstName: 'Иван' },
        },
        deps,
      ),
    )
    expect(draft.guest).toMatchObject({
      status: 'draft',
      isLead: true,
      citizenshipGroup: 'bg',
    })
    expect(draft.errors.map((e) => e.field)).toContain('egn')

    const early = await submitCheckIn({ stayId }, deps)
    expect(early).toEqual({
      ok: false,
      error: {
        kind: 'blocked',
        blockers: ['lead_guest_not_confirmed', 'house_rules_not_accepted'],
      },
    })

    const confirmed = valueOf(
      await confirmCheckInGuest(
        { stayId, guestId: draft.guest.id, identity: BG_LEAD },
        deps,
      ),
    )
    expect(confirmed.guest).toMatchObject({
      status: 'confirmed',
      entryMethod: 'scanned',
      isMinor: false,
    })
    expect(confirmed.warnings).toEqual([])

    valueOf(await acceptCheckInHouseRules({ stayId, version: 3 }, deps))
    valueOf(await confirmCheckInPrivacy({ stayId }, deps))
    const submitted = await submitCheckIn({ stayId }, deps)

    expect(submitted).toEqual({
      ok: true,
      value: { status: 'completed', newlyCompleted: true },
    })
    expect(await checkInRow(stayId)).toMatchObject({
      status: 'completed',
      completed_by: 'guest',
      house_rules_version: 3,
      locale: 'bg',
    })
    expect((await checkInRow(stayId))?.privacy_confirmed_at).not.toBeNull()
    expect(await auditRows()).toEqual([
      {
        actor: 'guest',
        action: 'house_rules_accepted',
        subjectType: 'stay',
        subjectId: stayId,
        details: { version: 3 },
      },
      {
        actor: 'guest',
        action: 'check_in_completed',
        subjectType: 'stay',
        subjectId: stayId,
        details: {
          guestCount: 1,
          houseRulesVersion: 3,
          checkInId: (await checkInRow(stayId))?.id,
        },
      },
    ])

    const view = valueOf(await startCheckIn({ stayId }, deps))
    expect(view).toMatchObject({
      status: 'completed',
      houseRulesAcceptedVersion: 3,
      privacyConfirmed: true,
      counts: { booked: 2, confirmed: 1, missing: 1, extra: 0 },
    })
    // Names only: the guest page never gets the ЕГН or document data back.
    expect(view.guests[0]?.names).toEqual({
      firstName: 'Иван',
      middleName: 'Петров',
      lastName: 'Иванов',
    })
    expect(JSON.stringify(view)).not.toContain('8503070004')
    expect(JSON.stringify(view)).not.toContain('AA1234567')
  })

  test('submitting again is a no-op: no second audit row', async () => {
    const stayId = await insertStay()
    await addLead(stayId)
    await acceptCheckInHouseRules({ stayId, version: 3 }, deps)
    await submitCheckIn({ stayId }, deps)

    const again = await submitCheckIn({ stayId }, deps)

    expect(again).toEqual({
      ok: true,
      value: { status: 'completed', newlyCompleted: false },
    })
    expect(
      (await auditRows()).filter((r) => r.action === 'check_in_completed'),
    ).toHaveLength(1)
  })

  test('accepting an old version of the house rules is refused; the current one then completes', async () => {
    const stayId = await insertStay()
    await addLead(stayId)

    expect(await acceptCheckInHouseRules({ stayId, version: 2 }, deps)).toEqual(
      {
        ok: false,
        error: { kind: 'house_rules_changed', currentVersion: 3 },
      },
    )
    expect(
      await acceptCheckInHouseRules(
        { stayId, version: 1 },
        { ...deps, currentHouseRulesVersion: null },
      ),
    ).toEqual({
      ok: false,
      error: { kind: 'no_house_rules' },
    })
    valueOf(await acceptCheckInHouseRules({ stayId, version: 3 }, deps))
    valueOf(await acceptCheckInHouseRules({ stayId, version: 3 }, deps))

    expect(
      (await auditRows()).filter((r) => r.action === 'house_rules_accepted'),
    ).toHaveLength(1)
    expect(valueOf(await submitCheckIn({ stayId }, deps)).newlyCompleted).toBe(
      true,
    )
  })

  test('the owner wrote new house rules after acceptance: submit asks again', async () => {
    const stayId = await insertStay()
    await addLead(stayId)
    await acceptCheckInHouseRules({ stayId, version: 3 }, deps)

    expect(
      await submitCheckIn({ stayId }, { ...deps, currentHouseRulesVersion: 4 }),
    ).toEqual({
      ok: false,
      error: { kind: 'blocked', blockers: ['house_rules_outdated'] },
    })
  })

  test('cancelled, no-show, purged and unknown stays are refused at every step', async () => {
    const cancelled = await insertStay({ status: 'cancelled' })
    const noShow = await insertStay({ noShowAt: NOW })
    const purged = await insertStay()
    await db.execute(
      sql`update stay set purged_at = now() where id = ${purged}`,
    )

    const kinds = await Promise.all(
      [cancelled, noShow, purged, UNKNOWN_ID].map(async (stayId) => {
        const results = [
          await startCheckIn({ stayId }, deps),
          await saveGuestDraft(
            { stayId, isLead: true, entryMethod: 'typed', identity: BG_LEAD },
            deps,
          ),
          await acceptCheckInHouseRules({ stayId, version: 3 }, deps),
          await confirmCheckInPrivacy({ stayId }, deps),
          await submitCheckIn({ stayId }, deps),
        ]
        return results.map((r) => (r.ok ? 'ok' : r.error.kind))
      }),
    )

    expect(kinds).toEqual([
      Array(5).fill('not_booked'),
      Array(5).fill('not_booked'),
      Array(5).fill('stay_purged'),
      Array(5).fill('stay_not_found'),
    ])
    expect(await rawRows(sql`select id from guest`)).toEqual([])
  })
})

describe('a stay whose check-in is being written elsewhere', () => {
  test('every writing step answers busy once the lock wait runs out, and writes nothing', async () => {
    const stayId = await insertStay()
    const draftId = valueOf(
      await saveGuestDraft(
        { stayId, isLead: true, entryMethod: 'typed', identity: BG_LEAD },
        deps,
      ),
    ).guest.id
    const shortWait = { ...deps, lockWaitMs: SHORT_LOCK_WAIT_MS }
    const lock = await holdCheckInLock(stayId)
    try {
      const busy = { ok: false, error: { kind: 'busy' } }
      expect(
        await saveGuestDraft(
          { stayId, entryMethod: 'typed', identity: DE_ADULT },
          shortWait,
        ),
      ).toEqual(busy)
      expect(
        await confirmCheckInGuest(
          { stayId, guestId: draftId, identity: BG_LEAD },
          shortWait,
        ),
      ).toEqual(busy)
      expect(
        await acceptCheckInHouseRules({ stayId, version: 3 }, shortWait),
      ).toEqual(busy)
      expect(await submitCheckIn({ stayId }, shortWait)).toEqual(busy)
    } finally {
      await lock.release()
    }
    const rows = await guestRows(stayId)
    expect(rows.map((row) => row.status)).toEqual(['draft'])
    expect((await checkInRow(stayId))?.house_rules_version).toBeNull()
    expect(await auditRows()).toEqual([])
  })
})

describe('reading a draft back', () => {
  test('returns the identity and own dates of a draft of this stay', async () => {
    const stayId = await insertStay()
    const saved = valueOf(
      await saveGuestDraft(
        {
          stayId,
          isLead: true,
          entryMethod: 'typed',
          identity: { citizenship: 'DE', firstName: 'Zoë' },
          arrivalOn: '2027-01-11',
        },
        deps,
      ),
    )

    const read = valueOf(
      await readGuestDraft({ stayId, guestId: saved.guest.id }, deps),
    )

    expect(read).toEqual({
      identity: { citizenship: 'DE', firstName: 'Zoë' },
      arrivalOn: '2027-01-11',
      departureOn: null,
    })
  })

  test('never returns a confirmed guest', async () => {
    const stayId = await insertStay()
    const guestId = await addLead(stayId)
    const read = await readGuestDraft({ stayId, guestId }, deps)
    expect(read).toEqual({ ok: false, error: { kind: 'guest_confirmed' } })
  })

  test('refuses a guest of another stay and an unknown guest', async () => {
    const mine = await insertStay()
    const other = await insertStay()
    const othersGuest = valueOf(
      await saveGuestDraft(
        {
          stayId: other,
          isLead: true,
          entryMethod: 'typed',
          identity: DE_ADULT,
        },
        deps,
      ),
    ).guest.id
    const expected = { ok: false, error: { kind: 'guest_not_found' } }
    expect(
      await readGuestDraft({ stayId: mine, guestId: othersGuest }, deps),
    ).toEqual(expected)
    expect(
      await readGuestDraft({ stayId: mine, guestId: UNKNOWN_ID }, deps),
    ).toEqual(expected)
  })

  test('refuses a stay that is not booked', async () => {
    const stayId = await insertStay({ status: 'cancelled' })
    const read = await readGuestDraft({ stayId, guestId: UNKNOWN_ID }, deps)
    expect(read).toEqual({ ok: false, error: { kind: 'not_booked' } })
  })
})
