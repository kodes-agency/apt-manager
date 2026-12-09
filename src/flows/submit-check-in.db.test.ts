// The guest-side check-in steps against a real Postgres: start, save each guest as a draft (decision 92), confirm it,
// accept the house rules, confirm the privacy notice and submit. Checks what is stored (encrypted, never plain), what
// comes back (codes, never values) and what is audited.
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { listGuests } from '#/modules/check-in/index.server'
import {
  BG_LEAD,
  DE_ADULT,
  DE_CHILD,
  NOW,
  UNKNOWN_ID,
  SHORT_LOCK_WAIT_MS,
  XK_ADULT,
  auditRows,
  captureLogs,
  checkInRow,
  cipher,
  db,
  guestRows,
  holdCheckInLock,
  insertStay,
  personalValuesIn,
  rawRows,
  resetTables,
} from './check-in-flows.test-support'
import {
  MAX_GUESTS_PER_STAY,
  acceptCheckInHouseRules,
  confirmCheckInGuest,
  confirmCheckInPrivacy,
  readGuestDraft,
  saveGuestDraft,
  startCheckIn,
  submitCheckIn,
} from './submit-check-in'
import type { SubmitCheckInDeps } from './submit-check-in'

const deps: SubmitCheckInDeps = {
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

async function addLead(
  stayId: string,
  identity: object = BG_LEAD,
): Promise<string> {
  const saved = valueOf(
    await saveGuestDraft(
      { stayId, isLead: true, entryMethod: 'typed', identity },
      deps,
    ),
  )
  valueOf(
    await confirmCheckInGuest(
      { stayId, guestId: saved.guest.id, identity },
      deps,
    ),
  )
  return saved.guest.id
}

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
        details: { guestCount: 1, houseRulesVersion: 3 },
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

describe('saving guests', () => {
  test('each guest is stored encrypted: no personal value in the row, and it reads back through the repo', async () => {
    const stayId = await insertStay()
    await addLead(stayId)
    const other = valueOf(
      await saveGuestDraft(
        { stayId, entryMethod: 'typed', identity: DE_ADULT },
        deps,
      ),
    )

    const rows = await guestRows(stayId)
    expect(rows).toHaveLength(2)
    expect(personalValuesIn(JSON.stringify(rows))).toEqual([])
    expect(String(rows[0]?.identity_enc)).toMatch(/^v1\./)
    const guests = await listGuests(db, cipher, stayId)
    expect(guests.map((g) => g.identity?.lastName)).toEqual([
      'Иванов',
      'Brandtner',
    ])
    expect(other.guest).toMatchObject({
      status: 'draft',
      isLead: false,
      citizenshipGroup: 'eea_ch',
    })
  })

  test('a second lead guest and a guest of another stay are refused', async () => {
    const stayId = await insertStay()
    const otherStay = await insertStay()
    await addLead(stayId)
    const otherGuest = await addLead(otherStay)

    const secondLead = await saveGuestDraft(
      { stayId, isLead: true, entryMethod: 'typed', identity: DE_ADULT },
      deps,
    )
    const foreign = await saveGuestDraft(
      { stayId, guestId: otherGuest, entryMethod: 'typed', identity: DE_ADULT },
      deps,
    )

    expect(secondLead).toEqual({ ok: false, error: { kind: 'lead_exists' } })
    expect(foreign).toEqual({ ok: false, error: { kind: 'guest_not_found' } })
  })

  test('a confirmed guest cannot be changed through the link (corrections go through the owner)', async () => {
    const stayId = await insertStay()
    const leadId = await addLead(stayId)

    const results = [
      await saveGuestDraft(
        { stayId, guestId: leadId, entryMethod: 'typed', identity: DE_ADULT },
        deps,
      ),
      await confirmCheckInGuest(
        { stayId, guestId: leadId, identity: DE_ADULT },
        deps,
      ),
    ]

    expect(results.map((r) => (r.ok ? 'ok' : r.error.kind))).toEqual([
      'guest_confirmed',
      'guest_confirmed',
    ])
    expect((await listGuests(db, cipher, stayId))[0]?.identity?.lastName).toBe(
      'Иванов',
    )
  })

  test('a draft is updated in place as the guest types', async () => {
    const stayId = await insertStay()
    const first = valueOf(
      await saveGuestDraft(
        { stayId, entryMethod: 'typed', identity: { citizenship: 'DE' } },
        deps,
      ),
    )

    const second = valueOf(
      await saveGuestDraft(
        {
          stayId,
          guestId: first.guest.id,
          entryMethod: 'typed',
          identity: DE_ADULT,
        },
        deps,
      ),
    )

    expect(second.guest.id).toBe(first.guest.id)
    expect(second.errors).toEqual([])
    expect(
      (await listGuests(db, cipher, stayId)).map((g) => g.identity?.firstName),
    ).toEqual(['Zoë'])
  })

  test(`no more than ${MAX_GUESTS_PER_STAY} guests per stay`, async () => {
    const stayId = await insertStay()
    for (let i = 0; i < MAX_GUESTS_PER_STAY; i += 1) {
      valueOf(
        await saveGuestDraft(
          { stayId, entryMethod: 'typed', identity: {} },
          deps,
        ),
      )
    }

    expect(
      await saveGuestDraft(
        { stayId, entryMethod: 'typed', identity: {} },
        deps,
      ),
    ).toEqual({
      ok: false,
      error: { kind: 'too_many_guests' },
    })
  })

  test('purged guest rows kept for an ЕСТИ row do not count toward the cap', async () => {
    const stayId = await insertStay()
    for (let i = 0; i < MAX_GUESTS_PER_STAY; i += 1) {
      valueOf(
        await saveGuestDraft(
          { stayId, entryMethod: 'typed', identity: {} },
          deps,
        ),
      )
    }
    await db.execute(
      sql`update guest set purged_at = now(), identity_enc = null where stay_id = ${stayId}`,
    )

    const saved = await saveGuestDraft(
      { stayId, entryMethod: 'typed', identity: {} },
      deps,
    )

    expect(saved.ok).toBe(true)
  })

  test('lead guests saved at the same time from several phones: only one is stored as lead', async () => {
    const stayId = await insertStay()
    await startCheckIn({ stayId }, deps)
    // Open six pool connections first, so the saves really run side by side.
    await Promise.all(
      Array.from({ length: 6 }, () => db.execute(sql`select pg_sleep(0.05)`)),
    )

    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        i % 2 === 0 ? BG_LEAD : DE_ADULT,
      ).map((identity) =>
        saveGuestDraft(
          { stayId, isLead: true, entryMethod: 'typed', identity },
          deps,
        ),
      ),
    )

    expect(results.filter((r) => r.ok)).toHaveLength(1)
    expect(results.flatMap((r) => (r.ok ? [] : [r.error.kind]))).toEqual(
      Array(5).fill('lead_exists'),
    )
    expect(
      (await guestRows(stayId)).filter((r) => r.is_lead === true),
    ).toHaveLength(1)
  })
})

describe('validation', () => {
  test('field errors name the field and a code, never the value submitted', async () => {
    const stayId = await insertStay()
    const bad = {
      ...BG_LEAD,
      firstName: 'Ivan',
      documentNumber: 'AA-12=SUM(1)',
      egn: '85030700',
      birthDate: '2031-01-01',
    }
    const saved = valueOf(
      await saveGuestDraft(
        {
          stayId,
          isLead: true,
          entryMethod: 'typed',
          identity: { ...bad, documentNumber: 'AA12' },
        },
        deps,
      ),
    )

    const structural = await saveGuestDraft(
      { stayId, guestId: saved.guest.id, entryMethod: 'typed', identity: bad },
      deps,
    )
    const confirm = await confirmCheckInGuest(
      {
        stayId,
        guestId: saved.guest.id,
        identity: { ...bad, documentNumber: 'AA12' },
      },
      deps,
    )

    expect(structural).toEqual({
      ok: false,
      error: {
        kind: 'invalid',
        issues: [{ field: 'documentNumber', code: 'document_number_invalid' }],
      },
    })
    expect(confirm.ok).toBe(false)
    if (confirm.ok || confirm.error.kind !== 'invalid')
      throw new Error('expected invalid')
    expect(confirm.error.issues).toEqual(
      expect.arrayContaining([
        { field: 'firstName', code: 'name_not_cyrillic' },
        { field: 'egn', code: 'egn_invalid' },
        { field: 'birthDate', code: 'birth_date_in_future' },
      ]),
    )
    const text = JSON.stringify([structural, confirm, saved])
    for (const value of [
      'Ivan',
      'AA-12',
      'SUM(1)',
      '85030700',
      '2031-01-01',
      'Петров',
    ]) {
      expect(text).not.toContain(value)
    }
    expect((await guestRows(stayId))[0]?.status).toBe('draft')
  })

  test('an ЕГН with a failed checksum is a warning only: the guest is confirmed', async () => {
    const stayId = await insertStay()
    const draft = valueOf(
      await saveGuestDraft(
        { stayId, isLead: true, entryMethod: 'typed', identity: {} },
        deps,
      ),
    )

    const confirmed = valueOf(
      await confirmCheckInGuest(
        {
          stayId,
          guestId: draft.guest.id,
          identity: { ...BG_LEAD, egn: '8503070001' },
        },
        deps,
      ),
    )

    expect(confirmed.guest.status).toBe('confirmed')
    expect(confirmed.warnings).toEqual([
      { field: 'egn', code: 'egn_checksum_mismatch' },
    ])
  })

  test('a minor without a document is confirmed and stored as a minor', async () => {
    const stayId = await insertStay({ numChild: 1 })
    await addLead(stayId)
    const draft = valueOf(
      await saveGuestDraft(
        { stayId, entryMethod: 'typed', identity: DE_CHILD },
        deps,
      ),
    )

    const confirmed = valueOf(
      await confirmCheckInGuest(
        { stayId, guestId: draft.guest.id, identity: DE_CHILD },
        deps,
      ),
    )

    expect(confirmed.guest).toMatchObject({
      status: 'confirmed',
      isMinor: true,
      citizenshipGroup: 'eea_ch',
    })
    expect((await guestRows(stayId))[1]).toMatchObject({
      is_minor: true,
      status: 'confirmed',
    })
  })

  test('the same document data is required of an adult', async () => {
    const stayId = await insertStay()
    const adult = { ...DE_CHILD, birthDate: '1990-01-01' }
    const draft = valueOf(
      await saveGuestDraft(
        { stayId, entryMethod: 'typed', identity: adult },
        deps,
      ),
    )

    const result = await confirmCheckInGuest(
      { stayId, guestId: draft.guest.id, identity: adult },
      deps,
    )

    expect(
      !result.ok &&
        result.error.kind === 'invalid' &&
        result.error.issues.map((i) => i.field),
    ).toEqual([
      'documentType',
      'documentNumber',
      'documentCountry',
      'documentIssuedOn',
    ])
  })

  test('a document with no date of issue printed on it is confirmed, and no date is stored', async () => {
    const stayId = await insertStay()
    const { documentIssuedOn: _none, ...undated } = DE_ADULT
    const identity = { ...undated, issueDateNotPrinted: 'yes' }
    const draft = valueOf(
      await saveGuestDraft(
        { stayId, isLead: true, entryMethod: 'typed', identity },
        deps,
      ),
    )

    valueOf(
      await confirmCheckInGuest(
        { stayId, guestId: draft.guest.id, identity },
        deps,
      ),
    )

    const stored = (await listGuests(db, cipher, stayId))[0]?.identity
    expect(stored).toMatchObject({ issueDateNotPrinted: 'yes' })
    expect(stored?.documentIssuedOn).toBeUndefined()
  })

  test('Kosovo (XK) is accepted in group other, without a date of issue', async () => {
    const stayId = await insertStay()
    await addLead(stayId)
    const draft = valueOf(
      await saveGuestDraft(
        { stayId, entryMethod: 'typed', identity: XK_ADULT },
        deps,
      ),
    )

    const confirmed = valueOf(
      await confirmCheckInGuest(
        { stayId, guestId: draft.guest.id, identity: XK_ADULT },
        deps,
      ),
    )

    expect(confirmed.guest).toMatchObject({
      status: 'confirmed',
      citizenshipGroup: 'other',
    })
    expect((await listGuests(db, cipher, stayId))[1]?.identity).toMatchObject({
      citizenship: 'XK',
      documentCountry: 'XK',
    })
  })
})

describe('a guest added later with their own dates (decision 81)', () => {
  test('own dates inside the stay are stored; the minor check uses the own arrival day', async () => {
    const stayId = await insertStay({
      arrivalOn: '2027-01-10',
      departureOn: '2027-01-15',
    })
    await addLead(stayId)
    await acceptCheckInHouseRules({ stayId, version: 3 }, deps)
    await submitCheckIn({ stayId }, deps)
    // 18 on 2027-01-12: a minor on the stay's arrival day, an adult on their own.
    const turning18 = { ...DE_ADULT, birthDate: '2009-01-12' }
    const draft = valueOf(
      await saveGuestDraft(
        {
          stayId,
          entryMethod: 'typed',
          identity: turning18,
          arrivalOn: '2027-01-12',
          departureOn: '2027-01-14',
        },
        deps,
      ),
    )

    const confirmed = valueOf(
      await confirmCheckInGuest(
        {
          stayId,
          guestId: draft.guest.id,
          identity: turning18,
          arrivalOn: '2027-01-12',
          departureOn: '2027-01-14',
        },
        deps,
      ),
    )

    expect(confirmed.guest).toMatchObject({
      status: 'confirmed',
      isMinor: false,
      arrivalOn: '2027-01-12',
      departureOn: '2027-01-14',
    })
  })

  test('crossed own dates are kept in the draft while the guest types, and block "Save guest"', async () => {
    const stayId = await insertStay({
      arrivalOn: '2027-01-10',
      departureOn: '2027-01-15',
    })
    await addLead(stayId)
    const crossed = { arrivalOn: '2027-01-12', departureOn: '2027-01-11' }

    const draft = valueOf(
      await saveGuestDraft(
        { stayId, entryMethod: 'typed', identity: DE_ADULT, ...crossed },
        deps,
      ),
    )
    const confirm = await confirmCheckInGuest(
      { stayId, guestId: draft.guest.id, identity: DE_ADULT, ...crossed },
      deps,
    )

    expect(draft.errors).toEqual([
      { field: 'departureOn', code: 'departure_not_after_arrival' },
    ])
    expect(draft.guest).toMatchObject({ status: 'draft', ...crossed })
    expect(confirm).toEqual({
      ok: false,
      error: {
        kind: 'invalid',
        issues: [{ field: 'departureOn', code: 'departure_not_after_arrival' }],
      },
    })
  })

  test('own dates outside the stay block "Save guest"; an invalid day is refused outright', async () => {
    const stayId = await insertStay({
      arrivalOn: '2027-01-10',
      departureOn: '2027-01-15',
    })
    await addLead(stayId)
    const draft = valueOf(
      await saveGuestDraft(
        {
          stayId,
          entryMethod: 'typed',
          identity: DE_ADULT,
          arrivalOn: '2027-01-09',
        },
        deps,
      ),
    )
    expect(draft.errors).toEqual([
      { field: 'arrivalOn', code: 'arrival_before_stay' },
    ])

    const outside = await confirmCheckInGuest(
      {
        stayId,
        guestId: draft.guest.id,
        identity: DE_ADULT,
        arrivalOn: '2027-01-12',
        departureOn: '2027-01-16',
      },
      deps,
    )
    const invalid = await saveGuestDraft(
      {
        stayId,
        guestId: draft.guest.id,
        entryMethod: 'typed',
        identity: DE_ADULT,
        arrivalOn: '2027-02-30',
      },
      deps,
    )

    expect(outside).toEqual({
      ok: false,
      error: {
        kind: 'invalid',
        issues: [{ field: 'departureOn', code: 'departure_after_stay' }],
      },
    })
    expect(invalid).toEqual({
      ok: false,
      error: {
        kind: 'invalid',
        issues: [{ field: 'arrivalOn', code: 'date_invalid' }],
      },
    })
    expect((await guestRows(stayId))[1]?.status).toBe('draft')
  })
})

test('no personal value reaches stdout or stderr during a whole check-in', async () => {
  const stayId = await insertStay()
  const logs = await captureLogs(async () => {
    await startCheckIn({ stayId }, deps)
    await addLead(stayId)
    const other = valueOf(
      await saveGuestDraft(
        { stayId, entryMethod: 'typed', identity: DE_ADULT },
        deps,
      ),
    )
    await confirmCheckInGuest(
      {
        stayId,
        guestId: other.guest.id,
        identity: { ...DE_ADULT, firstName: 'Иван' },
      },
      deps,
    )
    await acceptCheckInHouseRules({ stayId, version: 3 }, deps)
    await submitCheckIn({ stayId }, deps)
  })

  expect(logs).toContain('check_in_completed')
  expect(personalValuesIn(logs)).toEqual([])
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
