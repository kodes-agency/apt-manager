// The guest-side check-in steps against a real Postgres: saving guests as drafts, and a guest added later with their
// own dates (decision 81).
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { listGuests } from '#/modules/check-in/index.server'
import {
  BG_LEAD,
  DE_ADULT,
  cipher,
  db,
  guestRows,
  insertStay,
  personalValuesIn,
  resetTables,
} from './check-in-flows.test-support'
import {
  MAX_GUESTS_PER_STAY,
  acceptCheckInHouseRules,
  confirmCheckInGuest,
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
