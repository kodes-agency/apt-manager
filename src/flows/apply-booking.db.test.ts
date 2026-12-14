// apply-booking against a real Postgres: Beds24 snapshots in every order the webhook and the pull can deliver them,
// and the stay, its guest link and the beds24_event rows checked after each.
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { waitForAdvisoryLockWaiter } from '../../test/support/advisory-waiters'
import { applyBooking, loadRoomMap } from './apply-booking'
import { lockStayCheckIn } from './check-in-support'
import { purgeStayPersonal } from './purge-expired'
import {
  A10_ID,
  A11_ID,
  DEFAULT_EXPIRY,
  ORIGIN,
  applyDeps,
  at,
  auditRows,
  captureLogs,
  db,
  eventsOf,
  fakeSource,
  insertShownGrant,
  linksOf,
  newBookingId,
  onlyLink,
  resetTables,
  snapshot,
  stayIdOf,
  stayOf,
} from './beds24-flows.test-support'

beforeEach(resetTables)
afterAll(async () => {
  await resetTables()
  await db.$client.end()
})

const waitForAdvisoryWaiter = () =>
  waitForAdvisoryLockWaiter(db, 'the check-in lock')

const T1 = at('2027-01-01T10:00:00Z')
const T2 = at('2027-01-01T11:00:00Z')
const T3 = at('2027-01-01T12:00:00Z')
const T4 = at('2027-01-01T13:00:00Z')

describe('applyBooking: new bookings', () => {
  test('a confirmed booking creates the stay and one active link', async () => {
    const bookingId = newBookingId()

    const outcome = await applyBooking(
      snapshot({ bookingId }),
      'webhook',
      applyDeps(),
    )

    expect(outcome).toMatchObject({
      kind: 'applied',
      created: true,
      link: 'issued',
      changes: ['created'],
      waitingForApartment: false,
    })
    const stay = await stayOf(bookingId)
    expect(stay).toMatchObject({ status: 'confirmed', numAdult: 2 })
    const link = await onlyLink(await stayIdOf(bookingId))
    expect(link).toMatchObject({
      expiresAt: DEFAULT_EXPIRY,
      revokedAt: null,
      writtenAt: null,
      hasUrl: true,
    })
    expect(await eventsOf(bookingId)).toEqual([
      { outcome: 'applied', source: 'webhook' },
    ])
  })

  test('a request creates a pending stay without a link', async () => {
    const bookingId = newBookingId()
    await applyBooking(
      snapshot({ bookingId, status: 'request' }),
      'pull',
      applyDeps(),
    )
    expect(await stayOf(bookingId)).toMatchObject({ status: 'pending' })
    expect(await linksOf(await stayIdOf(bookingId))).toEqual([])
  })

  test('the virtual room makes a stay waiting for an apartment (alert fact)', async () => {
    const bookingId = newBookingId()
    const outcome = await applyBooking(
      snapshot({ bookingId, roomId: 761531 }),
      'webhook',
      applyDeps(),
    )
    expect(outcome).toMatchObject({
      kind: 'applied',
      waitingForApartment: true,
    })
    expect(await stayOf(bookingId)).toMatchObject({ apartmentId: null })
  })

  test('another property and an unknown room are ignored with an owner alert; black without', async () => {
    const other = newBookingId()
    const room = newBookingId()
    const black = newBookingId()
    const deps = applyDeps()
    expect(
      await applyBooking(
        snapshot({ bookingId: other, propertyId: 1 }),
        'pull',
        deps,
      ),
    ).toEqual({
      kind: 'ignored',
      reason: 'other_property',
      alertOwner: true,
      bookingId: other,
    })
    expect(
      await applyBooking(
        snapshot({ bookingId: room, roomId: 1 }),
        'pull',
        deps,
      ),
    ).toEqual({
      kind: 'ignored',
      reason: 'unknown_room',
      alertOwner: true,
      bookingId: room,
    })
    expect(
      await applyBooking(
        snapshot({ bookingId: black, status: 'black' }),
        'pull',
        deps,
      ),
    ).toEqual({
      kind: 'ignored',
      reason: 'black',
      alertOwner: false,
      bookingId: black,
    })
    expect(await stayOf(other)).toBeNull()
    expect(await eventsOf(room)).toEqual([
      { outcome: 'ignored', source: 'pull' },
    ])
  })

  test('a new booking changed twice at once (two seconds) ends as one stay with the newer data and one link', async () => {
    const bookingId = newBookingId()
    const outcomes = await Promise.all([
      applyBooking(
        snapshot({ bookingId, modifiedAt: T1 }),
        'webhook',
        applyDeps(),
      ),
      applyBooking(
        snapshot({ bookingId, modifiedAt: T2, numAdult: 3 }),
        'pull',
        applyDeps(),
      ),
    ])
    // T1 may land first (both applied) or second (stale).
    expect(outcomes.map((o) => o.kind)).toContain('applied')
    expect(outcomes.every((o) => o.kind !== 'conflict')).toBe(true)
    const stay = await stayOf(bookingId)
    expect(stay?.beds24ModifiedAt).toEqual(T2)
    expect(stay?.numAdult).toBe(3)
    expect(await linksOf(await stayIdOf(bookingId))).toHaveLength(1)
  })
})

describe('applyBooking: order and repeats', () => {
  test('an older message after a newer one is stale and changes nothing', async () => {
    const bookingId = newBookingId()
    await applyBooking(
      snapshot({ bookingId, modifiedAt: T2, departure: '2027-01-13' }),
      'webhook',
      applyDeps(),
    )
    const stayId = await stayIdOf(bookingId)
    const before = await linksOf(stayId)

    const outcome = await applyBooking(
      snapshot({ bookingId, modifiedAt: T1, status: 'cancelled' }),
      'webhook',
      applyDeps(),
    )

    expect(outcome).toEqual({ kind: 'stale' })
    expect(await stayOf(bookingId)).toMatchObject({
      status: 'confirmed',
      departureOn: '2027-01-13',
      beds24ModifiedAt: T2,
    })
    expect(await linksOf(stayId)).toEqual(before)
    expect((await eventsOf(bookingId)).map((e) => e.outcome)).toEqual([
      'applied',
      'stale',
    ])
  })

  test('an exact re-delivery is already recorded: nothing is written', async () => {
    const bookingId = newBookingId()
    const message = snapshot({ bookingId, modifiedAt: T1 })
    await applyBooking(message, 'webhook', applyDeps())
    const stayId = await stayIdOf(bookingId)
    const links = await linksOf(stayId)

    const outcome = await applyBooking(message, 'pull', applyDeps(T2))

    expect(outcome).toEqual({ kind: 'already_recorded' })
    expect(await eventsOf(bookingId)).toHaveLength(1)
    expect(await linksOf(stayId)).toEqual(links)
  })

  test('a second change inside the same second is applied as Beds24 has the booking now', async () => {
    const bookingId = newBookingId()
    const beds24 = fakeSource()
    await applyBooking(
      snapshot({ bookingId, modifiedAt: T1 }),
      'webhook',
      applyDeps(),
    )
    beds24.seed(snapshot({ bookingId, modifiedAt: T1, numAdult: 4 }))
    const outcome = await applyBooking(
      snapshot({ bookingId, modifiedAt: T1, numAdult: 4 }),
      'webhook',
      applyDeps(undefined, {}, beds24),
    )
    expect(outcome).toMatchObject({
      kind: 'applied',
      created: false,
      changes: ['guests_count_changed'],
    })
    expect(await stayOf(bookingId)).toMatchObject({ numAdult: 4 })
    expect(await eventsOf(bookingId)).toHaveLength(1)
  })
})

describe('applyBooking: cancellation and the link', () => {
  test('a cancellation without a protected code revokes the link (audited)', async () => {
    const bookingId = newBookingId()
    await applyBooking(
      snapshot({ bookingId, modifiedAt: T1 }),
      'webhook',
      applyDeps(),
    )
    const outcome = await applyBooking(
      snapshot({ bookingId, modifiedAt: T2, status: 'cancelled' }),
      'webhook',
      applyDeps(),
    )
    expect(outcome).toMatchObject({ kind: 'applied', link: 'revoked' })
    const stayId = await stayIdOf(bookingId)
    const link = await onlyLink(stayId)
    expect(link).toMatchObject({
      revokeReason: 'cancelled',
      revokeHeld: false,
      hasUrl: false,
    })
    expect(await auditRows()).toEqual([
      {
        actor: 'system',
        action: 'link_revoked',
        subjectType: 'guest_link',
        subjectId: link.id,
        details: { linkId: link.id, reason: 'cancelled' },
      },
    ])
  })

  test('a cancellation with a protected code holds the link', async () => {
    const bookingId = newBookingId()
    const now = at('2027-01-09T12:00:00Z') // a day before check-in
    await applyBooking(
      snapshot({ bookingId, modifiedAt: T1 }),
      'webhook',
      applyDeps(now),
    )
    const stayId = await stayIdOf(bookingId)
    await insertShownGrant(
      stayId,
      {
        startsAt: at('2027-01-10T13:00:00Z'),
        endsAt: at('2027-01-12T09:00:00Z'),
      },
      at('2027-01-09T08:00:00Z'),
    )

    const outcome = await applyBooking(
      snapshot({ bookingId, modifiedAt: T2, status: 'cancelled' }),
      'webhook',
      applyDeps(now),
    )

    expect(outcome).toMatchObject({ kind: 'applied', link: 'held' })
    expect(await onlyLink(stayId)).toMatchObject({
      revokedAt: null,
      revokeHeld: true,
    })
  })

  test('cancelled (held) → request → confirmed unholds the same link', async () => {
    const bookingId = newBookingId()
    const now = at('2027-01-09T12:00:00Z')
    await applyBooking(
      snapshot({ bookingId, modifiedAt: T1 }),
      'webhook',
      applyDeps(now),
    )
    const stayId = await stayIdOf(bookingId)
    const original = await onlyLink(stayId)
    await insertShownGrant(
      stayId,
      {
        startsAt: at('2027-01-10T13:00:00Z'),
        endsAt: at('2027-01-12T09:00:00Z'),
      },
      at('2027-01-09T08:00:00Z'),
    )
    const deps = applyDeps(now)

    await applyBooking(
      snapshot({ bookingId, modifiedAt: T2, status: 'cancelled' }),
      'webhook',
      deps,
    )
    await applyBooking(
      snapshot({ bookingId, modifiedAt: T3, status: 'request' }),
      'webhook',
      deps,
    )
    expect(await onlyLink(stayId)).toMatchObject({ revokeHeld: true })
    const outcome = await applyBooking(
      snapshot({ bookingId, modifiedAt: T4, status: 'confirmed' }),
      'webhook',
      deps,
    )

    expect(outcome).toMatchObject({ kind: 'applied', link: 'unheld' })
    expect(await onlyLink(stayId)).toMatchObject({
      id: original.id,
      tokenHash: original.tokenHash,
      revokedAt: null,
      revokeHeld: false,
    })
  })

  test('cancelled (revoked) → confirmed issues a new link', async () => {
    const bookingId = newBookingId()
    const deps = applyDeps()
    await applyBooking(snapshot({ bookingId, modifiedAt: T1 }), 'pull', deps)
    await applyBooking(
      snapshot({ bookingId, modifiedAt: T2, status: 'cancelled' }),
      'pull',
      deps,
    )
    const outcome = await applyBooking(
      snapshot({ bookingId, modifiedAt: T3 }),
      'pull',
      deps,
    )
    expect(outcome).toMatchObject({ link: 'issued' })
    const links = await linksOf(await stayIdOf(bookingId))
    expect(links.map((l) => l.revokeReason)).toEqual(['cancelled', null])
    expect(links[0]?.tokenHash).not.toBe(links[1]?.tokenHash)
  })
})

describe('applyBooking: a purged cancelled stay that is reinstated', () => {
  /** A booked stay with a completed check-in and a confirmed lead, then cancelled and purged on the grace period. */
  async function cancelledAndPurged(bookingId: number) {
    const deps = applyDeps()
    await applyBooking(snapshot({ bookingId, modifiedAt: T1 }), 'pull', deps)
    const stayId = await stayIdOf(bookingId)
    await db.execute(sql`
      insert into check_in (id, stay_id, status, completed_at, completed_by, guests_scanned)
      values ('ci-1', ${stayId}, 'completed', now(), 'guest', 1)`)
    await db.execute(sql`
      insert into guest (id, stay_id, check_in_id, position, is_lead, entry_method, status, citizenship_group)
      values ('g-lead', ${stayId}, 'ci-1', 1, true, 'typed', 'confirmed', 'bg'),
             ('g-kept', ${stayId}, 'ci-1', 2, false, 'typed', 'confirmed', 'bg')`)
    await applyBooking(
      snapshot({ bookingId, modifiedAt: T2, status: 'cancelled' }),
      'pull',
      deps,
    )
    await db.transaction((tx) => purgeStayPersonal(tx, stayId, T2))
    return { deps, stayId }
  }

  async function row(query: ReturnType<typeof sql>) {
    return (await db.execute(query)).rows
  }

  test('purged_at is cleared, the purged guests go and the check-in starts over', async () => {
    const bookingId = newBookingId()
    const { deps, stayId } = await cancelledAndPurged(bookingId)
    expect(
      await row(sql`select purged_at from stay where id = ${stayId}`),
    ).not.toEqual([{ purged_at: null }])

    const outcome = await applyBooking(
      snapshot({ bookingId, modifiedAt: T3 }),
      'pull',
      deps,
    )

    expect(outcome).toMatchObject({ kind: 'applied' })
    expect(outcome.kind === 'applied' && outcome.changes).toContain(
      'reinstated',
    )
    expect(
      await row(sql`select purged_at from stay where id = ${stayId}`),
    ).toEqual([{ purged_at: null }])
    expect(
      await row(sql`select id from guest where stay_id = ${stayId}`),
    ).toEqual([])
    expect(
      await row(
        sql`select status, completed_at, completed_by, guests_scanned from check_in where stay_id = ${stayId}`,
      ),
    ).toEqual([
      {
        status: 'not_started',
        completed_at: null,
        completed_by: null,
        guests_scanned: 0,
      },
    ])
  })

  test('a purged guest that a registration row still refers to stays, but as a draft that is not the lead', async () => {
    const bookingId = newBookingId()
    const { deps, stayId } = await cancelledAndPurged(bookingId)
    await db.execute(sql`
      insert into registration (id, stay_id, guest_id, apartment_id, place_uin, register_uin, action, status, void_reason)
      values ('r-1', ${stayId}, 'g-lead', ${A10_ID}, 'place', 'reg-1', 'NEW', 'void', 'no_longer_needed')`)

    await applyBooking(snapshot({ bookingId, modifiedAt: T3 }), 'pull', deps)

    expect(
      await row(
        sql`select id, status, is_lead, purged_at is not null as purged from guest where stay_id = ${stayId}`,
      ),
    ).toEqual([{ id: 'g-lead', status: 'draft', is_lead: false, purged: true }])
  })

  test('a purged cancelled stay does not get its lead name or OTA reference back from a later message', async () => {
    const bookingId = newBookingId()
    const { deps, stayId } = await cancelledAndPurged(bookingId)
    const purgedAt = await row(
      sql`select purged_at from stay where id = ${stayId}`,
    )

    // The pull re-applies the valid bookings each run while an unreadable one holds its cursor: the same message
    // again, and a later one, both cancelled and both carrying the personal data.
    const again = await applyBooking(
      snapshot({
        bookingId,
        modifiedAt: T2,
        status: 'cancelled',
        otaReference: 'HMABC123',
      }),
      'pull',
      deps,
    )
    const later = await applyBooking(
      snapshot({
        bookingId,
        modifiedAt: T3,
        status: 'cancelled',
        otaReference: 'HMABC123',
      }),
      'pull',
      deps,
    )

    expect(again).toMatchObject({ kind: 'already_recorded' })
    expect(later.kind === 'applied' && later.changes).toEqual([])
    expect(
      await row(
        sql`select lead_name_enc is null as no_name, ota_reference, purged_at from stay where id = ${stayId}`,
      ),
    ).toEqual([
      {
        no_name: true,
        ota_reference: null,
        purged_at: purgedAt[0]?.purged_at,
      },
    ])
  })

  test('the lead name and OTA reference of a reinstated purged stay are written again', async () => {
    const bookingId = newBookingId()
    const { deps, stayId } = await cancelledAndPurged(bookingId)

    await applyBooking(
      snapshot({ bookingId, modifiedAt: T3, otaReference: 'HMABC123' }),
      'pull',
      deps,
    )

    expect(
      await row(
        sql`select lead_name_enc is not null as has_name, ota_reference, purged_at from stay where id = ${stayId}`,
      ),
    ).toEqual([{ has_name: true, ota_reference: 'HMABC123', purged_at: null }])
  })

  test('a reinstatement waits for a purge of the same stay and locks in the purge order, so neither is aborted', async () => {
    const bookingId = newBookingId()
    const { deps, stayId } = await cancelledAndPurged(bookingId)
    let purged: () => void = () => undefined
    const purgeIsInside = new Promise<void>((resolve) => {
      purged = resolve
    })
    let finish: () => void = () => undefined
    const purgeMayFinish = new Promise<void>((resolve) => {
      finish = resolve
    })
    // A purge's lock order: the stay's check-in lock, its guest rows, and only then the stay row.
    const purge = db.transaction(async (tx) => {
      await lockStayCheckIn(tx, stayId)
      await tx.execute(
        sql`update guest set updated_at = now() where stay_id = ${stayId}`,
      )
      purged()
      await purgeMayFinish
      await tx.execute(
        sql`update stay set last_synced_at = now() where id = ${stayId}`,
      )
    })
    await purgeIsInside

    const reinstating = applyBooking(
      snapshot({ bookingId, modifiedAt: T3 }),
      'pull',
      deps,
    )
    await waitForAdvisoryWaiter()
    finish()

    await purge
    expect(await reinstating).toMatchObject({ kind: 'applied' })
    expect(
      await row(sql`select purged_at from stay where id = ${stayId}`),
    ).toEqual([{ purged_at: null }])
  })

  test('a reinstated stay that was never purged is left alone', async () => {
    const bookingId = newBookingId()
    const deps = applyDeps()
    await applyBooking(snapshot({ bookingId, modifiedAt: T1 }), 'pull', deps)
    const stayId = await stayIdOf(bookingId)
    await db.execute(sql`
      insert into check_in (id, stay_id, status, completed_at, completed_by)
      values ('ci-1', ${stayId}, 'completed', now(), 'guest')`)
    await db.execute(sql`
      insert into guest (id, stay_id, check_in_id, position, is_lead, entry_method, status, citizenship_group)
      values ('g-lead', ${stayId}, 'ci-1', 1, true, 'typed', 'confirmed', 'bg')`)
    await applyBooking(
      snapshot({ bookingId, modifiedAt: T2, status: 'cancelled' }),
      'pull',
      deps,
    )

    await applyBooking(snapshot({ bookingId, modifiedAt: T3 }), 'pull', deps)

    expect(
      await row(sql`select id, status from guest where stay_id = ${stayId}`),
    ).toEqual([{ id: 'g-lead', status: 'confirmed' }])
    expect(
      await row(sql`select status from check_in where stay_id = ${stayId}`),
    ).toEqual([{ status: 'completed' }])
  })
})

describe('applyBooking: a purged no-show whose mark Beds24 clears', () => {
  async function row(query: ReturnType<typeof sql>) {
    return (await db.execute(query)).rows
  }

  /** A stay Beds24 marked as a no-show, with a completed check-in, then purged (decision 102). */
  async function noShowAndPurged(
    bookingId: number,
    status: 'confirmed' | 'cancelled',
  ) {
    const deps = applyDeps()
    await applyBooking(
      snapshot({ bookingId, modifiedAt: T1, subStatus: 'noShow' }),
      'pull',
      deps,
    )
    const stayId = await stayIdOf(bookingId)
    await db.execute(sql`
      insert into check_in (id, stay_id, status, completed_at, completed_by, guests_scanned)
      values ('ci-1', ${stayId}, 'completed', now(), 'guest', 1)`)
    await db.execute(sql`
      insert into guest (id, stay_id, check_in_id, position, is_lead, entry_method, status, citizenship_group)
      values ('g-lead', ${stayId}, 'ci-1', 1, true, 'typed', 'confirmed', 'bg')`)
    if (status === 'cancelled') {
      await applyBooking(
        snapshot({ bookingId, modifiedAt: T2, status, subStatus: 'noShow' }),
        'pull',
        deps,
      )
    }
    await db.transaction((tx) => purgeStayPersonal(tx, stayId, T2))
    return { deps, stayId }
  }

  test('reopens it as a reinstatement does: purged_at cleared, the purged guests gone, check-in started over', async () => {
    const bookingId = newBookingId()
    const { deps, stayId } = await noShowAndPurged(bookingId, 'confirmed')

    const outcome = await applyBooking(
      snapshot({ bookingId, modifiedAt: T3 }),
      'pull',
      deps,
    )

    expect(outcome.kind === 'applied' && outcome.changes).toContain(
      'no_show_cleared',
    )
    expect(
      await row(sql`select purged_at from stay where id = ${stayId}`),
    ).toEqual([{ purged_at: null }])
    expect(
      await row(sql`select id from guest where stay_id = ${stayId}`),
    ).toEqual([])
    expect(
      await row(sql`select status from check_in where stay_id = ${stayId}`),
    ).toEqual([{ status: 'not_started' }])
  })

  test('a cancelled stay stays purged', async () => {
    const bookingId = newBookingId()
    const { deps, stayId } = await noShowAndPurged(bookingId, 'cancelled')

    const outcome = await applyBooking(
      snapshot({ bookingId, modifiedAt: T3, status: 'cancelled' }),
      'pull',
      deps,
    )

    expect(outcome.kind === 'applied' && outcome.changes).toContain(
      'no_show_cleared',
    )
    expect(
      await row(
        sql`select purged_at is not null as purged from stay where id = ${stayId}`,
      ),
    ).toEqual([{ purged: true }])
  })
})

describe('applyBooking: dates', () => {
  test('a date extension moves the link expiry', async () => {
    const bookingId = newBookingId()
    await applyBooking(
      snapshot({ bookingId, modifiedAt: T1 }),
      'webhook',
      applyDeps(),
    )
    const outcome = await applyBooking(
      snapshot({ bookingId, modifiedAt: T2, departure: '2027-01-15' }),
      'webhook',
      applyDeps(),
    )
    expect(outcome).toMatchObject({
      kind: 'applied',
      changes: ['dates_changed'],
      expiryMoved: true,
    })
    expect(await onlyLink(await stayIdOf(bookingId))).toMatchObject({
      expiresAt: at('2027-01-16T21:59:59.999Z'),
    })
  })
})

describe('applyBooking: logs', () => {
  test('logs ids and kinds, never the guest name, token or link', async () => {
    const bookingId = newBookingId()
    const logs = await captureLogs(async () => {
      await applyBooking(snapshot({ bookingId }), 'webhook', applyDeps())
    })
    expect(logs).toContain(String(bookingId))
    expect(logs).not.toContain('Ivan')
    expect(logs).not.toContain(ORIGIN)
    expect(logs).not.toContain('/s/')
  })
})

describe('loadRoomMap', () => {
  test('reads the apartments and keeps the virtual rooms', async () => {
    const rooms = await loadRoomMap(db, [761531])
    expect(rooms).toEqual({
      apartments: [
        { id: A10_ID, code: 'A10', beds24RoomId: 761494 },
        { id: A11_ID, code: 'A11', beds24RoomId: 761495 },
      ],
      virtualRoomIds: [761531],
    })
  })
})
