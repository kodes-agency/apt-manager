// apply-booking against a real Postgres: Beds24 snapshots in every order the webhook and the pull can deliver them,
// and the stay, its guest link and the beds24_event rows checked after each.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { applyBooking, loadRoomMap } from './apply-booking'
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
