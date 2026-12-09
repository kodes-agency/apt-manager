// The stays repo against a real Postgres: loading what decideApply needs, persisting a decision together with its
// beds24_event row, the race guards, the read model and the owner's writes.
import { eq, inArray, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, afterEach, describe, expect, inject, test } from 'vitest'
import {
  createFieldCipher,
  keyRingFromEnv,
} from '#/platform/crypto/field-encryption'
import { decideApply } from './model/apply'
import type { ApplyContext, ApplyDecision } from './model/apply'
import { SNAPSHOT, applied, now } from './model/apply.fixtures'
import type { BookingSnapshot } from './booking-source'
import { getStayRecord, listStaysInWindow, loadApplyBasis } from './repo'
import {
  clearLeftEarly,
  clearOwnerNoShow,
  clearTimeOverride,
  markFallbackShown,
  markLeftEarly,
  markNoShow,
  persistApply,
  purgeBeds24EventsBefore,
  purgeStayPersonalData,
  setLinkItemId,
  setTimeOverride,
} from './repo-writes'
import { beds24Event, stay } from './schema'

const db = drizzle(inject('databaseUrl'))
const cipher = createFieldCipher(
  keyRingFromEnv({ DATA_KEY_V1: 'ab'.repeat(32) }),
)

const A10_ID = '019b0000-0000-7000-8000-000000000a10'
const A11_ID = '019b0000-0000-7000-8000-000000000a11'
const FIRST_BOOKING = 7_100_000
const BOOKINGS = Array.from({ length: 30 }, (_, i) => FIRST_BOOKING + i)
const CONTEXT: ApplyContext = {
  propertyId: 369898,
  rooms: {
    apartments: [
      { id: A10_ID, code: 'A10', beds24RoomId: 761494 },
      { id: A11_ID, code: 'A11', beds24RoomId: 761495 },
    ],
    virtualRoomIds: [761531],
  },
  stayTimes: { checkInTime: '15:00', checkOutTime: '11:00' },
  now: now(),
  guestLinkWrittenAt: null,
}

afterEach(async () => {
  await db.delete(stay).where(inArray(stay.beds24BookingId, BOOKINGS))
  await db.delete(beds24Event).where(inArray(beds24Event.bookingId, BOOKINGS))
})

afterAll(async () => {
  await db.$client.end()
})

function snapshot(
  index: number,
  patch: Partial<BookingSnapshot> = {},
): BookingSnapshot {
  return { ...SNAPSHOT, bookingId: FIRST_BOOKING + index, ...patch }
}

/** A later change to booking `index`, `minutes` after the base snapshot. */
function later(
  index: number,
  patch: Partial<BookingSnapshot>,
  minutes: number,
): BookingSnapshot {
  return snapshot(index, {
    modifiedAt: new Date(SNAPSHOT.modifiedAt.getTime() + minutes * 60_000),
    ...patch,
  })
}

function decide(
  existing: Parameters<typeof decideApply>[0],
  snap: BookingSnapshot,
  highest: Date | null = null,
): ApplyDecision {
  return decideApply(existing, snap, CONTEXT, highest)
}

/** Applies a snapshot the way the flow will: load, decide, persist. */
async function applySnapshot(
  snap: BookingSnapshot,
  source: 'webhook' | 'pull' = 'webhook',
) {
  const basis = await loadApplyBasis(db, cipher, snap.bookingId)
  const decision = decide(basis.existing, snap, basis.highestSeenModifiedAt)
  const result = await persistApply(db, cipher, {
    decision,
    bookingId: snap.bookingId,
    modifiedAt: snap.modifiedAt,
    source,
    receivedAt: now(),
  })
  return { basis, decision, result }
}

async function createStay(index = 0, patch: Partial<BookingSnapshot> = {}) {
  const { result, decision } = await applySnapshot(snapshot(index, patch))
  if (!result.ok || result.value.stayId === null) {
    throw new Error('seed apply failed')
  }
  return { id: result.value.stayId, facts: applied(decision).stay }
}

async function eventsOf(bookingId: number) {
  return db
    .select()
    .from(beds24Event)
    .where(eq(beds24Event.bookingId, bookingId))
}

describe('loadApplyBasis', () => {
  test('is empty for a booking never seen', async () => {
    const basis = await loadApplyBasis(db, cipher, FIRST_BOOKING)
    expect(basis).toEqual({
      existing: null,
      highestSeenModifiedAt: null,
      existingPurged: false,
    })
  })

  test('returns the stored stay as the apply input, lead name decrypted', async () => {
    const { facts } = await createStay()
    const basis = await loadApplyBasis(db, cipher, FIRST_BOOKING)
    expect(basis.existing).toEqual(facts)
    expect(basis.existing?.leadName).toBe('Ivana Petrova')
    expect(basis.highestSeenModifiedAt).toEqual(SNAPSHOT.modifiedAt)
  })

  test('says whether the stored stay was purged', async () => {
    const { facts } = await createStay()
    expect(
      (await loadApplyBasis(db, cipher, FIRST_BOOKING)).existingPurged,
    ).toBe(false)
    await purgeStayPersonalData(db, facts.id, new Date('2027-02-01T00:00:00Z'))
    expect(
      (await loadApplyBasis(db, cipher, FIRST_BOOKING)).existingPurged,
    ).toBe(true)
  })

  test('the highest modified_at counts ignored and stale events too', async () => {
    await createStay()
    const late = later(0, { roomId: 999 }, 30) // unknown room: ignored
    await applySnapshot(late)
    const basis = await loadApplyBasis(db, cipher, FIRST_BOOKING)
    expect(basis.highestSeenModifiedAt).toEqual(late.modifiedAt)
  })

  test('a late older message is stale after a newer ignored one', async () => {
    // Cancelled first: ignored (never seen). A confirmed message older than it must not bring the booking back.
    await applySnapshot(later(0, { status: 'cancelled' }, 20))
    const { decision, result } = await applySnapshot(later(0, {}, 10))
    expect(decision.kind).toBe('stale')
    expect(result.ok).toBe(true)
    expect((await ids()).length).toBe(0)
    const events = await eventsOf(FIRST_BOOKING)
    expect(events.map((e) => e.outcome).sort()).toEqual(['ignored', 'stale'])
  })

  test('a message ignored as future_time never counts as seen (B8)', async () => {
    await createStay()
    const future = later(0, { status: 'cancelled' }, 60 * 24 * 365)
    const { decision } = await applySnapshot(future)
    expect(decision).toMatchObject({ kind: 'ignored', reason: 'future_time' })
    const basis = await loadApplyBasis(db, cipher, FIRST_BOOKING)
    expect(basis.highestSeenModifiedAt).toEqual(SNAPSHOT.modifiedAt)
  })

  test('another booking does not count', async () => {
    await createStay(0)
    const basis = await loadApplyBasis(db, cipher, FIRST_BOOKING + 1)
    expect(basis.highestSeenModifiedAt).toBeNull()
  })
})

describe('persistApply', () => {
  test('create writes the stay and one applied event, with the lead name encrypted', async () => {
    const { id } = await createStay()

    const row = (await db.select().from(stay).where(eq(stay.id, id))).at(0)
    expect(row?.leadNameEnc).not.toBeNull()
    expect(row?.leadNameEnc).not.toContain('Ivana')
    expect(row).toMatchObject({
      beds24BookingId: FIRST_BOOKING,
      apartmentId: A10_ID,
      status: 'confirmed',
      channel: 'airbnb',
      arrivalOn: '2027-01-10',
      departureOn: '2027-01-12',
    })
    const events = await eventsOf(FIRST_BOOKING)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      outcome: 'applied',
      source: 'webhook',
      note: null,
    })
  })

  test('update changes the same row and adds a second event', async () => {
    const { id } = await createStay()
    const { result } = await applySnapshot(
      later(0, { arrival: '2027-01-11', numAdult: 3 }, 5),
    )

    expect(result).toMatchObject({ ok: true, value: { stayId: id } })
    const record = await getStayRecord(db, cipher, id)
    expect(record).toMatchObject({ arrivalOn: '2027-01-11', numAdult: 3 })
    expect(await eventsOf(FIRST_BOOKING)).toHaveLength(2)
  })

  test('an ignored decision writes only its event, with the reason as note', async () => {
    const { result } = await applySnapshot(snapshot(0, { propertyId: 1 }))
    expect(result).toMatchObject({ ok: true, value: { stayId: null } })
    const rows = await db
      .select()
      .from(stay)
      .where(eq(stay.beds24BookingId, FIRST_BOOKING))
    expect(rows).toEqual([])
    const events = await eventsOf(FIRST_BOOKING)
    expect(events[0]).toMatchObject({
      outcome: 'ignored',
      note: 'other_property',
    })
  })

  test('a truly identical re-delivery is refused and writes nothing', async () => {
    const { id } = await createStay()
    const before = await getStayRecord(db, cipher, id)
    const again = await applySnapshot(snapshot(0))
    expect(again.decision.kind).toBe('update')
    expect(again.result).toEqual({ ok: false, error: 'already_recorded' })
    expect(await getStayRecord(db, cipher, id)).toEqual(before)
    expect(await eventsOf(FIRST_BOOKING)).toHaveLength(1)
  })

  test('an identical re-delivery of an ignored message stays a no-op', async () => {
    await applySnapshot(snapshot(0, { roomId: 999 }))
    const again = await applySnapshot(snapshot(0, { roomId: 999 }))
    expect(again.result).toEqual({ ok: false, error: 'already_recorded' })
    expect(await ids()).toEqual([])
    expect(await eventsOf(FIRST_BOOKING)).toHaveLength(1)
  })

  test.each(['webhook', 'pull'] as const)(
    'a second change inside the same second (%s, same modifiedTime, other content) is applied; only the event row is skipped',
    async (source) => {
      const { id } = await createStay()
      const sameSecond = snapshot(0, { numAdult: 4, departure: '2027-01-13' })
      const { decision, result } = await applySnapshot(sameSecond, source)
      expect(applied(decision).changes.map((c) => c.type)).toEqual([
        'dates_changed',
        'guests_count_changed',
      ])
      expect(result).toMatchObject({ ok: true, value: { stayId: id } })
      expect(await getStayRecord(db, cipher, id)).toMatchObject({
        numAdult: 4,
        departureOn: '2027-01-13',
      })
      const events = await eventsOf(FIRST_BOOKING)
      expect(events).toHaveLength(1)
      expect(result.ok && result.value.eventId).toBe(events[0]?.id)
    },
  )

  test('a message ignored at time T, then a placeable one at the same T, creates the stay', async () => {
    await applySnapshot(snapshot(0, { roomId: 999 }))
    const { decision, result } = await applySnapshot(snapshot(0), 'pull')
    expect(decision.kind).toBe('create')
    expect(result).toMatchObject({ ok: true })
    expect(await ids()).toHaveLength(1)
    // The one event row of that second now says what was applied (the ignored-bookings alert reads it).
    expect(await eventsOf(FIRST_BOOKING)).toEqual([
      expect.objectContaining({ outcome: 'applied', note: null }),
    ])
  })

  test("with tie 'refuse', new content in a recorded second is a typed tie and writes nothing", async () => {
    const { id } = await createStay(0)
    const snap = snapshot(0, { numAdult: 5 })
    const basis = await loadApplyBasis(db, cipher, snap.bookingId)
    const result = await persistApply(db, cipher, {
      decision: decide(basis.existing, snap, basis.highestSeenModifiedAt),
      bookingId: snap.bookingId,
      modifiedAt: snap.modifiedAt,
      source: 'webhook',
      receivedAt: now(),
      tie: 'refuse',
    })
    expect(result).toEqual({ ok: false, error: 'tie' })
    expect((await getStayRecord(db, cipher, id))?.numAdult).toBe(2)
    // A true re-delivery is still already_recorded, not a tie.
    const again = await persistApply(db, cipher, {
      decision: decide(
        basis.existing,
        snapshot(0),
        basis.highestSeenModifiedAt,
      ),
      bookingId: snap.bookingId,
      modifiedAt: snap.modifiedAt,
      source: 'pull',
      receivedAt: now(),
      tie: 'refuse',
    })
    expect(again).toEqual({ ok: false, error: 'already_recorded' })
  })

  test('a lost GUESTLINK id in a same-second message is a real change too', async () => {
    const { id } = await createStay(0, {
      guestLinkItem: { id: 55, text: 'https://x.test/s/a' },
    })
    const { result } = await applySnapshot(snapshot(0, { guestLinkItem: null }))
    expect(result.ok).toBe(true)
    expect((await getStayRecord(db, cipher, id))?.beds24LinkItemId).toBeNull()
  })

  test('two concurrent applies of the same change: one wins, the other is a typed error', async () => {
    const snap = snapshot(1)
    const decision = decide(null, snap)
    const write = {
      decision,
      bookingId: snap.bookingId,
      modifiedAt: snap.modifiedAt,
      source: 'webhook' as const,
      receivedAt: now(),
    }
    const results = await Promise.all([
      persistApply(db, cipher, write),
      persistApply(db, cipher, { ...write, source: 'pull' }),
    ])
    expect(results.filter((r) => r.ok)).toHaveLength(1)
    expect(results.filter((r) => !r.ok)).toEqual([
      { ok: false, error: 'already_recorded' },
    ])
    expect(await eventsOf(snap.bookingId)).toHaveLength(1)
  })

  test('two concurrent creates of one booking at different times: the loser gets stay_exists and leaves no event', async () => {
    const first = snapshot(2)
    const second = snapshot(2, {
      modifiedAt: new Date(first.modifiedAt.getTime() + 60_000),
    })
    const writeOf = (snap: BookingSnapshot) => ({
      decision: decide(null, snap),
      bookingId: snap.bookingId,
      modifiedAt: snap.modifiedAt,
      source: 'pull' as const,
      receivedAt: now(),
    })
    const results = await Promise.all([
      persistApply(db, cipher, writeOf(first)),
      persistApply(db, cipher, writeOf(second)),
    ])
    expect(results.filter((r) => r.ok)).toHaveLength(1)
    expect(results.filter((r) => !r.ok)).toEqual([
      { ok: false, error: 'stay_exists' },
    ])
    expect(await eventsOf(first.bookingId)).toHaveLength(1)
  })

  test('an update that lost to a newer one is refused (concurrent_update) and keeps the newer data', async () => {
    const { id, facts } = await createStay(3)
    // The newer change lands after the loser has read the stay but before it writes.
    const loser = decide(facts, later(3, { numAdult: 5 }, 5))
    await applySnapshot(later(3, { numAdult: 7 }, 10))
    const result = await persistApply(db, cipher, {
      decision: loser,
      bookingId: FIRST_BOOKING + 3,
      modifiedAt: new Date(SNAPSHOT.modifiedAt.getTime() + 5 * 60_000),
      source: 'pull',
      receivedAt: now(),
    })
    expect(result).toEqual({ ok: false, error: 'concurrent_update' })
    expect((await getStayRecord(db, cipher, id))?.numAdult).toBe(7)
    expect(await eventsOf(FIRST_BOOKING + 3)).toHaveLength(2)
  })

  test('a failure after the event insert rolls the event back with the caller transaction', async () => {
    const snap = snapshot(4)
    await expect(
      db.transaction(async (tx) => {
        await persistApply(tx, cipher, {
          decision: decide(null, snap),
          bookingId: snap.bookingId,
          modifiedAt: snap.modifiedAt,
          source: 'webhook',
          receivedAt: now(),
        })
        throw new Error('flow failed later')
      }),
    ).rejects.toThrow('flow failed later')
    expect(await eventsOf(snap.bookingId)).toEqual([])
    const basis = await loadApplyBasis(db, cipher, snap.bookingId)
    expect(basis.existing).toBeNull()
  })

  test('persists the no-show owner/beds24 marks the decision carries', async () => {
    const { id } = await createStay(5, { subStatus: 'noShow' })
    const record = await getStayRecord(db, cipher, id)
    expect(record?.noShowBy).toBe('beds24')
    expect(record?.noShowAt).toEqual(now())
  })

  test('keeps the encrypted lead name bound to its own row', async () => {
    const { id } = await createStay(6)
    const other = await createStay(7)
    const row = (await db.select().from(stay).where(eq(stay.id, id))).at(0)
    await db
      .update(stay)
      .set({ leadNameEnc: row?.leadNameEnc ?? null })
      .where(eq(stay.id, other.id))
    // A value copied from another row cannot be read: the stay still loads, with the name marked unreadable.
    expect(await getStayRecord(db, cipher, other.id)).toMatchObject({
      leadName: null,
      leadNameUnreadable: true,
    })
  })
})

describe('an unreadable lead name (review L7-02, L2-05)', () => {
  const GARBAGE = 'v1:not-a-real-ciphertext'

  async function corruptedStay(index = 0) {
    const { id } = await createStay(index)
    await db.update(stay).set({ leadNameEnc: GARBAGE }).where(eq(stay.id, id))
    return id
  }

  async function storedName(id: string) {
    return (
      await db
        .select({ enc: stay.leadNameEnc })
        .from(stay)
        .where(eq(stay.id, id))
    ).at(0)?.enc
  }

  test('lists the stay with no name and the flag, and a readable one with the flag off', async () => {
    const bad = await corruptedStay(0)
    const good = await createStay(1)

    const listed = await listStaysInWindow(db, cipher, {
      fromDay: '2000-01-01',
      toDay: '2999-12-31',
    })

    const records = listed.ok ? listed.value : []
    expect(records.find((r) => r.id === bad)).toMatchObject({
      leadName: null,
      leadNameUnreadable: true,
    })
    expect(records.find((r) => r.id === good.id)).toMatchObject({
      leadName: 'Ivana Petrova',
      leadNameUnreadable: false,
    })
  })

  test('an update from Beds24 without a name keeps the stored value instead of wiping it', async () => {
    const id = await corruptedStay()

    const { result } = await applySnapshot(
      later(0, { leadName: null, numAdult: 3 }, 5),
    )

    expect(result.ok).toBe(true)
    expect((await getStayRecord(db, cipher, id))?.numAdult).toBe(3)
    expect(await storedName(id)).toBe(GARBAGE)
  })

  test('an update that brings a name writes a fresh value and the stay reads again', async () => {
    const id = await corruptedStay()

    await applySnapshot(later(0, { leadName: 'Мария Тестова' }, 5))

    expect(await getStayRecord(db, cipher, id)).toMatchObject({
      leadName: 'Мария Тестова',
      leadNameUnreadable: false,
    })
  })

  describe('without decrypting the name (decryptName: false)', () => {
    /** A cipher that fails the test when anything asks it to decrypt. */
    const noDecrypt = {
      encrypt: cipher.encrypt,
      decrypt: () => {
        throw new Error('the lead name must not be decrypted')
      },
    }
    const window = { fromDay: '2000-01-01', toDay: '2999-12-31' }

    test('a record read for a caller that never shows the name does not decrypt it', async () => {
      const good = await createStay(0)
      const bad = await corruptedStay(1)

      const goodRecord = await getStayRecord(db, noDecrypt, good.id, {
        decryptName: false,
      })
      const badRecord = await getStayRecord(db, noDecrypt, bad, {
        decryptName: false,
      })

      expect(goodRecord).toMatchObject({
        leadName: null,
        leadNameUnreadable: false,
        leadNameStored: true,
      })
      expect(badRecord).toMatchObject({
        leadName: null,
        leadNameUnreadable: false,
        leadNameStored: true,
      })
    })

    test('a listing reads no names and says which stays hold one', async () => {
      const named = await createStay(0)
      const unnamed = await createStay(1, { leadName: null })

      const listed = await listStaysInWindow(db, noDecrypt, window, {
        decryptName: false,
      })

      const records = listed.ok ? listed.value : []
      expect(records.find((r) => r.id === named.id)?.leadNameStored).toBe(true)
      expect(records.find((r) => r.id === unnamed.id)?.leadNameStored).toBe(
        false,
      )
    })

    test('the default still decrypts, flags unreadable names and says a name is stored', async () => {
      const bad = await corruptedStay()
      expect(await getStayRecord(db, cipher, bad)).toMatchObject({
        leadName: null,
        leadNameUnreadable: true,
        leadNameStored: true,
      })
    })

    test('an apply step never overwrites a stored name it could not read', async () => {
      const id = await corruptedStay()
      // The apply reads with the default (decrypting) path; a read for another caller must not change the column.
      await getStayRecord(db, noDecrypt, id, { decryptName: false })
      await applySnapshot(later(0, { leadName: null, numAdult: 2 }, 5))
      expect(await storedName(id)).toBe(GARBAGE)
    })
  })

  test('the retention purge clears the unreadable value', async () => {
    const id = await corruptedStay()

    expect(await purgeStayPersonalData(db, id, new Date())).toBe(true)

    expect(await storedName(id)).toBeNull()
  })
})

describe('getStayRecord and listStaysInWindow', () => {
  test('returns the read model with the derived short id', async () => {
    const { id } = await createStay()
    const record = await getStayRecord(db, cipher, id)
    expect(record).toMatchObject({
      id,
      shortId: FIRST_BOOKING.toString(36),
      leadName: 'Ivana Petrova',
      leftEarlyOn: null,
      estiPriceOverride: null,
      fallbackShownAt: null,
      purgedAt: null,
    })
  })

  test('is null for an unknown id', async () => {
    expect(await getStayRecord(db, cipher, 'missing')).toBeNull()
  })

  test('lists the stays overlapping a window, oldest arrival first', async () => {
    await createStay(0, { arrival: '2027-01-10', departure: '2027-01-12' })
    await createStay(1, { arrival: '2027-01-05', departure: '2027-01-10' })
    await createStay(2, { arrival: '2027-01-13', departure: '2027-01-15' })
    await createStay(3, { arrival: '2027-02-01', departure: '2027-02-03' })

    const result = await listStaysInWindow(db, cipher, {
      fromDay: '2027-01-10',
      toDay: '2027-01-12',
    })

    expect(result.ok && result.value.map((s) => s.beds24BookingId)).toEqual([
      FIRST_BOOKING + 1,
      FIRST_BOOKING,
    ])
  })

  test('refuses a window that is not calendar days or runs backwards', async () => {
    expect(
      await listStaysInWindow(db, cipher, {
        fromDay: 'x',
        toDay: '2027-01-01',
      }),
    ).toEqual({ ok: false, error: 'invalid_window' })
    expect(
      await listStaysInWindow(db, cipher, {
        fromDay: '2027-01-02',
        toDay: '2027-01-01',
      }),
    ).toEqual({ ok: false, error: 'invalid_window' })
  })
})

describe('owner actions', () => {
  test('markNoShow records the owner as the source and keeps the first time', async () => {
    const { id } = await createStay()
    const first = new Date('2027-01-11T08:00:00Z')
    expect(await markNoShow(db, id, first)).toEqual({
      ok: true,
      value: undefined,
    })
    await markNoShow(db, id, new Date('2027-01-12T08:00:00Z'))
    const record = await getStayRecord(db, cipher, id)
    expect(record).toMatchObject({ noShowAt: first, noShowBy: 'owner' })
  })

  test('markNoShow takes over a Beds24 mark, so a later Beds24 clear keeps it', async () => {
    const { id } = await createStay(0, { subStatus: 'noShow' })
    await markNoShow(db, id, new Date('2027-01-12T08:00:00Z'))
    expect((await getStayRecord(db, cipher, id))?.noShowBy).toBe('owner')
  })

  test('clearOwnerNoShow clears only the owner mark', async () => {
    const owner = await createStay(0)
    await markNoShow(db, owner.id, new Date('2027-01-11T08:00:00Z'))
    const beds24 = await createStay(1, { subStatus: 'noShow' })

    expect(await clearOwnerNoShow(db, owner.id)).toEqual({
      ok: true,
      value: undefined,
    })
    expect(await clearOwnerNoShow(db, beds24.id)).toEqual({
      ok: false,
      error: 'not_owner_mark',
    })
    expect(await getStayRecord(db, cipher, owner.id)).toMatchObject({
      noShowAt: null,
      noShowBy: null,
    })
    expect((await getStayRecord(db, cipher, beds24.id))?.noShowBy).toBe(
      'beds24',
    )
  })

  test('actions on an unknown stay say not_found', async () => {
    expect(await markNoShow(db, 'missing', now())).toEqual({
      ok: false,
      error: 'not_found',
    })
    expect(await clearOwnerNoShow(db, 'missing')).toEqual({
      ok: false,
      error: 'not_found',
    })
    expect(await markLeftEarly(db, 'missing', '2027-01-11')).toEqual({
      ok: false,
      error: 'not_found',
    })
  })

  test('markLeftEarly stores a day inside the stay, clearLeftEarly removes it', async () => {
    const { id } = await createStay()
    expect(await markLeftEarly(db, id, '2027-01-11')).toEqual({
      ok: true,
      value: undefined,
    })
    expect((await getStayRecord(db, cipher, id))?.leftEarlyOn).toBe(
      '2027-01-11',
    )
    await clearLeftEarly(db, id)
    expect((await getStayRecord(db, cipher, id))?.leftEarlyOn).toBeNull()
  })

  test.each([
    ['not a day', '11/01/2027'],
    ['before arrival', '2027-01-09'],
    ['after departure', '2027-01-13'],
  ])('markLeftEarly refuses a day that is %s', async (_name, day) => {
    const { id } = await createStay()
    expect(await markLeftEarly(db, id, day)).toEqual({
      ok: false,
      error: 'invalid_day',
    })
    expect((await getStayRecord(db, cipher, id))?.leftEarlyOn).toBeNull()
  })

  test('setTimeOverride stores the instants and flags the override', async () => {
    const { id } = await createStay()
    const checkOutAt = new Date('2027-01-12T15:00:00Z')
    expect(
      await setTimeOverride(db, id, { checkInAt: null, checkOutAt }),
    ).toEqual({
      ok: true,
      value: undefined,
    })
    expect(await getStayRecord(db, cipher, id)).toMatchObject({
      timesOverridden: true,
      checkOutAt,
    })
  })

  test.each([
    ['both empty', null, null],
    [
      'check-out before check-in',
      new Date('2027-01-12T10:00:00Z'),
      new Date('2027-01-10T10:00:00Z'),
    ],
    ['an invalid date', new Date('nope'), null],
  ])('setTimeOverride refuses %s', async (_name, checkInAt, checkOutAt) => {
    const { id } = await createStay()
    expect(await setTimeOverride(db, id, { checkInAt, checkOutAt })).toEqual({
      ok: false,
      error: 'invalid_times',
    })
    expect((await getStayRecord(db, cipher, id))?.timesOverridden).toBe(false)
  })

  test('clearTimeOverride goes back to the settings times on the booked days', async () => {
    const { id, facts } = await createStay()
    await setTimeOverride(db, id, {
      checkInAt: new Date('2027-01-10T08:00:00Z'),
      checkOutAt: new Date('2027-01-12T15:00:00Z'),
    })

    const result = await clearTimeOverride(db, id, {
      checkInTime: '15:00',
      checkOutTime: '11:00',
    })

    expect(result).toEqual({ ok: true, value: undefined })
    expect(await getStayRecord(db, cipher, id)).toMatchObject({
      timesOverridden: false,
      checkInAt: facts.checkInAt,
      checkOutAt: facts.checkOutAt,
    })
  })

  test('clearTimeOverride with times not set stores empty times', async () => {
    const { id } = await createStay()
    await clearTimeOverride(db, id, { checkInTime: null, checkOutTime: null })
    expect(await getStayRecord(db, cipher, id)).toMatchObject({
      checkInAt: null,
      checkOutAt: null,
    })
  })

  test('setLinkItemId stores and clears the Beds24 info item id', async () => {
    const { id } = await createStay()
    expect(await setLinkItemId(db, id, 555)).toEqual({
      ok: true,
      value: undefined,
    })
    expect((await getStayRecord(db, cipher, id))?.beds24LinkItemId).toBe(555)
    await setLinkItemId(db, id, null)
    expect((await getStayRecord(db, cipher, id))?.beds24LinkItemId).toBeNull()
    expect(await setLinkItemId(db, id, 0)).toEqual({
      ok: false,
      error: 'invalid_item_id',
    })
  })
})

describe('markFallbackShown', () => {
  const SHOWN_AT = new Date('2027-01-01T18:00:00.000Z')

  test('sets fallback_shown_at once and says whether it changed', async () => {
    const { id } = await createStay(0)

    const first = await markFallbackShown(db, id, SHOWN_AT)
    const again = await markFallbackShown(db, id, new Date())

    expect([first, again]).toEqual([true, false])
    expect((await getStayRecord(db, cipher, id))?.fallbackShownAt).toEqual(
      SHOWN_AT,
    )
  })

  test('false for an unknown stay', async () => {
    expect(
      await markFallbackShown(
        db,
        '01a00000-0000-7000-8000-000000000000',
        SHOWN_AT,
      ),
    ).toBe(false)
  })
})

describe('purgeBeds24EventsBefore', () => {
  test('deletes events received before the cutoff and keeps the rest', async () => {
    await createStay(0)
    await createStay(1)
    await db.execute(
      sql`update beds24_event set received_at = '2026-10-01T00:00:00Z' where booking_id = ${FIRST_BOOKING}`,
    )

    const deleted = await purgeBeds24EventsBefore(
      db,
      new Date('2026-11-01T00:00:00Z'),
    )

    expect(deleted).toBe(1)
    expect(await eventsOf(FIRST_BOOKING)).toEqual([])
    expect(await eventsOf(FIRST_BOOKING + 1)).toHaveLength(1)
  })
})

describe('purgeStayPersonalData', () => {
  const PURGED_AT = new Date('2029-01-13T01:30:00.000Z')

  test('clears the lead name and sets purged_at once; the stay itself stays readable', async () => {
    const { id } = await createStay(0, { leadName: 'Мария Тестова' })

    const first = await purgeStayPersonalData(db, id, PURGED_AT)
    const again = await purgeStayPersonalData(db, id, new Date())

    expect([first, again]).toEqual([true, false])
    const row = (await db.select().from(stay).where(eq(stay.id, id))).at(0)
    expect(row?.leadNameEnc).toBeNull()
    expect(row?.purgedAt).toEqual(PURGED_AT)
    expect(await getStayRecord(db, cipher, id)).toMatchObject({
      leadName: null,
      purgedAt: PURGED_AT,
      status: 'confirmed',
    })
  })

  test('a lead name written again after the purge is cleared, keeping the first purged_at', async () => {
    const { id } = await createStay(0, { leadName: 'Мария Тестова' })
    await purgeStayPersonalData(db, id, PURGED_AT)
    await db
      .update(stay)
      .set({
        leadNameEnc: cipher.encrypt(
          { table: 'stay', column: 'lead_name_enc', rowId: id },
          'Мария',
        ),
      })
      .where(eq(stay.id, id))

    expect(await purgeStayPersonalData(db, id, new Date())).toBe(true)
    expect(await getStayRecord(db, cipher, id)).toMatchObject({
      leadName: null,
      purgedAt: PURGED_AT,
    })
  })

  test('false for an unknown stay', async () => {
    expect(
      await purgeStayPersonalData(
        db,
        '01a00000-0000-7000-8000-000000000000',
        PURGED_AT,
      ),
    ).toBe(false)
  })
})

async function ids(): Promise<string[]> {
  const rows = await db
    .select({ id: stay.id })
    .from(stay)
    .where(eq(stay.beds24BookingId, FIRST_BOOKING))
  return rows.map((r) => r.id)
}

// A10 and A11 are referenced so a change of the seeded ids shows up here, not as a foreign key surprise.
test('the seeded apartments exist', async () => {
  const rows = await db.execute(
    sql`select id from apartment where id in (${A10_ID}, ${A11_ID})`,
  )
  expect(rows.rows).toHaveLength(2)
})
