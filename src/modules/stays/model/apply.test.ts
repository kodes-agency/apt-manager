import { describe, expect, test } from 'vitest'
import { decideApply } from './apply'
import type { StayFacts } from './apply'
import {
  CONTEXT,
  now,
  nextDay,
  SNAPSHOT,
  applied,
  change,
  later,
  stored,
} from './apply.fixtures'

describe('decideApply: new bookings', () => {
  test('a confirmed booking creates a confirmed stay in its apartment', () => {
    const decision = applied(decideApply(null, SNAPSHOT, CONTEXT, null))
    expect(decision.kind).toBe('create')
    expect(decision.changes).toEqual([{ type: 'created' }])
    expect(decision.stay).toMatchObject({
      beds24BookingId: 81000001,
      beds24MasterId: null,
      beds24RoomId: 761494,
      apartmentId: 'apt-a10',
      status: 'confirmed',
      beds24Status: 'confirmed',
      beds24SubStatus: null,
      channel: 'airbnb',
      otaReference: 'HMABC123',
      arrivalOn: '2027-01-10',
      departureOn: '2027-01-12',
      checkInAt: new Date('2027-01-10T13:00:00Z'),
      checkOutAt: new Date('2027-01-12T09:00:00Z'),
      timesOverridden: false,
      numAdult: 2,
      numChild: 1,
      leadName: 'Ivana Petrova',
      noShowAt: null,
      noShowBy: null,
      cancelledAt: null,
      beds24ModifiedAt: SNAPSHOT.modifiedAt,
      beds24LinkItemId: null,
      lastSyncedAt: now(),
    })
    expect(decision.stay.id).toMatch(/^[0-9a-f-]{36}$/)
  })

  test('a new-status booking is confirmed (decision 64)', () => {
    expect(stored({ status: 'new' }).status).toBe('confirmed')
  })

  test.each(['request', 'inquiry'] as const)('a %s is pending', (status) => {
    expect(stored({ status }).status).toBe('pending')
  })

  test('a booking in the virtual room waits for an apartment', () => {
    const stay = stored({ roomId: 761531, channel: 'booking' })
    expect(stay.apartmentId).toBeNull()
    expect(stay.beds24RoomId).toBe(761531)
  })

  test('a booking cancelled before the app saw it is ignored quietly', () => {
    expect(
      decideApply(null, { ...SNAPSHOT, status: 'cancelled' }, CONTEXT, null),
    ).toEqual({
      kind: 'ignored',
      reason: 'cancelled_before_seen',
      alertOwner: false,
    })
  })

  test('without settings times the check-in and check-out stay empty', () => {
    const context = {
      ...CONTEXT,
      stayTimes: { checkInTime: null, checkOutTime: null },
    }
    const stay = applied(decideApply(null, SNAPSHOT, context, null)).stay
    expect(stay.checkInAt).toBeNull()
    expect(stay.checkOutAt).toBeNull()
  })

  test('a noShow sub-status on arrival is stored with its time', () => {
    expect(stored({ subStatus: 'noShow' })).toMatchObject({
      noShowAt: now(),
      noShowBy: 'beds24',
    })
  })

  test('a booking first seen as a no-show says so in its changes, not only `created` (L2)', () => {
    const decision = applied(
      decideApply(null, { ...SNAPSHOT, subStatus: 'noShow' }, CONTEXT, null),
    )
    expect(decision.changes).toEqual([
      { type: 'created' },
      { type: 'no_show_marked' },
    ])
  })

  test('an ordinary new booking lists only `created`', () => {
    expect(applied(decideApply(null, SNAPSHOT, CONTEXT, null)).changes).toEqual(
      [{ type: 'created' }],
    )
  })

  test('the guest link info item id is adopted', () => {
    const stay = stored({ guestLinkItem: { id: 77, text: 'https://x.test/g' } })
    expect(stay.beds24LinkItemId).toBe(77)
  })

  test('a new stay without info items in the message has no item id', () => {
    expect(stored({ guestLinkItem: undefined }).beds24LinkItemId).toBeNull()
  })
})

describe('decideApply: the GUESTLINK info item id (D17, M4)', () => {
  const withItem = (): ReturnType<typeof stored> =>
    stored({ guestLinkItem: { id: 555, text: 'https://x.test/s/a' } })

  test('info items included and no GUESTLINK item: the stored id is cleared', () => {
    const decision = applied(
      decideApply(withItem(), change({ guestLinkItem: null }), later, null),
    )
    expect(decision.stay.beds24LinkItemId).toBeNull()
  })

  test('info items not in this message: the stored id is kept', () => {
    const decision = applied(
      decideApply(
        withItem(),
        change({ guestLinkItem: undefined }),
        later,
        null,
      ),
    )
    expect(decision.stay.beds24LinkItemId).toBe(555)
  })

  // M1: the app wrote the item 3 minutes after the stored change; Beds24 messages from before that write do not
  // know the item yet, so their missing GUESTLINK says nothing about it.
  const writtenAt = (): Date =>
    new Date(SNAPSHOT.modifiedAt.getTime() + 3 * 60_000)
  const afterWrite = (): typeof later => ({
    ...later,
    guestLinkWrittenAt: writtenAt(),
  })

  test('a late message from before the app wrote the item keeps the stored id (M1)', () => {
    const decision = applied(
      decideApply(
        withItem(),
        change({ guestLinkItem: null }, 2),
        afterWrite(),
        null,
      ),
    )
    expect(decision.stay.beds24LinkItemId).toBe(555)
    expect(decision.stay.numAdult).toBe(2)
  })

  test('a message from the very second of the write keeps the stored id too (M1)', () => {
    const decision = applied(
      decideApply(
        withItem(),
        change({ guestLinkItem: null }, 3),
        afterWrite(),
        null,
      ),
    )
    expect(decision.stay.beds24LinkItemId).toBe(555)
  })

  test('a message from after the write without the item clears it (deleted in Beds24)', () => {
    const decision = applied(
      decideApply(
        withItem(),
        change({ guestLinkItem: null }, 4),
        afterWrite(),
        null,
      ),
    )
    expect(decision.stay.beds24LinkItemId).toBeNull()
  })

  test('an item id in a message older than the write is still adopted', () => {
    const item = { id: 777, text: 'https://x.test/s/b' }
    const decision = applied(
      decideApply(
        withItem(),
        change({ guestLinkItem: item }, 2),
        afterWrite(),
        null,
      ),
    )
    expect(decision.stay.beds24LinkItemId).toBe(777)
  })

  test('a different item id from Beds24 wins', () => {
    const item = { id: 777, text: 'https://x.test/s/b' }
    const decision = applied(
      decideApply(withItem(), change({ guestLinkItem: item }), later, null),
    )
    expect(decision.stay.beds24LinkItemId).toBe(777)
  })
})

describe('decideApply: ignored and stale', () => {
  test('owner blocks (black) never become stays', () => {
    expect(
      decideApply(null, { ...SNAPSHOT, status: 'black' }, CONTEXT, null),
    ).toEqual({
      kind: 'ignored',
      reason: 'black',
      alertOwner: false,
    })
  })

  test('a stay turned into a block is ignored but alerts the owner', () => {
    expect(
      decideApply(stored(), change({ status: 'black' }), later, null),
    ).toEqual({
      kind: 'ignored',
      reason: 'black',
      alertOwner: true,
    })
  })

  test('another property is ignored with an alert', () => {
    expect(
      decideApply(null, { ...SNAPSHOT, propertyId: 1 }, CONTEXT, null),
    ).toEqual({
      kind: 'ignored',
      reason: 'other_property',
      alertOwner: true,
    })
  })

  test('an unknown room is ignored with an alert, also for a known stay', () => {
    const expected = {
      kind: 'ignored',
      reason: 'unknown_room',
      alertOwner: true,
    }
    expect(
      decideApply(null, { ...SNAPSHOT, roomId: 5 }, CONTEXT, null),
    ).toEqual(expected)
    expect(decideApply(stored(), change({ roomId: 5 }), later, null)).toEqual(
      expected,
    )
  })

  test('an older modifiedTime does not overwrite newer data', () => {
    const newer = applied(
      decideApply(null, change({ numAdult: 3 }), CONTEXT, null),
    ).stay
    expect(decideApply(newer, SNAPSHOT, later, null)).toEqual({ kind: 'stale' })
  })

  test('the same modifiedTime is applied again: only beds24_event decides "already applied" (decision 65)', () => {
    // A failed apply writes nothing, so a retry or the pull must still go through; re-applying is harmless.
    const decision = applied(decideApply(stored(), SNAPSHOT, later, null))
    expect(decision.kind).toBe('update')
    expect(decision.changes).toEqual([])
    expect(decision.stay.lastSyncedAt).toEqual(nextDay())
  })

  test('cancelled seen first (ignored), then the older confirmed message arrives late: stale (D17, H1)', () => {
    const cancelledSeen = change({ status: 'cancelled' }, 10).modifiedAt
    expect(decideApply(null, SNAPSHOT, CONTEXT, cancelledSeen)).toEqual({
      kind: 'stale',
    })
  })

  test('a newer modifiedTime seen only in beds24_event also makes an older message stale', () => {
    const seen = change({}, 30).modifiedAt
    expect(
      decideApply(stored(), change({ numAdult: 4 }, 10), later, seen),
    ).toEqual({ kind: 'stale' })
  })

  test('the highest seen modifiedTime itself is applied again (only beds24_event dedupes)', () => {
    const snapshot = change({ numAdult: 4 }, 10)
    const decision = applied(
      decideApply(stored(), snapshot, later, snapshot.modifiedAt),
    )
    expect(decision.stay.numAdult).toBe(4)
  })

  test('a newer message than everything seen is applied', () => {
    const decision = applied(
      decideApply(null, change({}, 10), CONTEXT, SNAPSHOT.modifiedAt),
    )
    expect(decision.kind).toBe('create')
  })

  test('a retry after a failed apply (stay still older) applies the change', () => {
    const decision = applied(
      decideApply(stored(), change({ numAdult: 4 }), later, null),
    )
    expect(decision.stay.numAdult).toBe(4)
  })
})

describe('decideApply: status changes', () => {
  test('a request becoming confirmed is confirmed', () => {
    const decision = applied(
      decideApply(
        stored({ status: 'request' }),
        change({ status: 'confirmed' }),
        later,
        null,
      ),
    )
    expect(decision.stay.status).toBe('confirmed')
    expect(decision.changes).toEqual([{ type: 'confirmed' }])
  })

  test('new → confirmed in Beds24 is no change for the stay', () => {
    const decision = applied(
      decideApply(
        stored({ status: 'new' }),
        change({ status: 'confirmed' }),
        later,
        null,
      ),
    )
    expect(decision.changes).toEqual([])
    expect(decision.stay.beds24Status).toBe('confirmed')
  })

  test('confirmed back to request is unconfirmed', () => {
    const decision = applied(
      decideApply(stored(), change({ status: 'request' }), later, null),
    )
    expect(decision.changes).toEqual([{ type: 'unconfirmed' }])
  })

  test.each(['confirmed', 'inquiry'] as const)(
    'a %s booking cancelled',
    (status) => {
      const decision = applied(
        decideApply(
          stored({ status }),
          change({ status: 'cancelled' }),
          later,
          null,
        ),
      )
      expect(decision.stay.status).toBe('cancelled')
      expect(decision.stay.cancelledAt).toEqual(nextDay())
      expect(decision.changes).toEqual([
        {
          type: 'cancelled',
          from: status === 'inquiry' ? 'pending' : 'confirmed',
        },
      ])
    },
  )

  test('a cancelled stay confirmed again is reinstated', () => {
    const cancelled = applied(
      decideApply(stored(), change({ status: 'cancelled' }), later, null),
    ).stay
    const decision = applied(
      decideApply(cancelled, change({ status: 'confirmed' }, 10), later, null),
    )
    expect(decision.stay.status).toBe('confirmed')
    expect(decision.stay.cancelledAt).toBeNull()
    expect(decision.changes).toEqual([{ type: 'reinstated', to: 'confirmed' }])
  })

  test('a repeated cancellation keeps the first cancellation time', () => {
    const cancelled = applied(
      decideApply(stored(), change({ status: 'cancelled' }), later, null),
    ).stay
    const again = applied(
      decideApply(
        cancelled,
        change({ status: 'cancelled', numChild: 0 }, 10),
        { ...CONTEXT, now: new Date('2026-12-09T00:00:00Z') },
        null,
      ),
    )
    expect(again.stay.cancelledAt).toEqual(nextDay())
    expect(again.changes.map((c) => c.type)).toEqual(['guests_count_changed'])
  })
})

describe('decideApply: review wave 4 guards', () => {
  test('a message dated more than 5 minutes ahead of now is ignored as future_time (B8)', () => {
    const ahead = (minutes: number) =>
      new Date(CONTEXT.now.getTime() + minutes * 60_000)
    expect(
      decideApply(null, { ...SNAPSHOT, modifiedAt: ahead(6) }, CONTEXT, null),
    ).toEqual({ kind: 'ignored', reason: 'future_time', alertOwner: true })
    expect(
      decideApply(null, { ...SNAPSHOT, modifiedAt: ahead(5) }, CONTEXT, null)
        .kind,
    ).toBe('create')
  })

  test('a same-second message never moves a cancelled stay back (B2)', () => {
    const cancelled: StayFacts = {
      ...stored(),
      status: 'cancelled',
      beds24Status: 'cancelled',
      cancelledAt: now(),
    }
    const sameSecond = { ...SNAPSHOT, status: 'confirmed' as const }
    expect(
      decideApply(cancelled, sameSecond, later, SNAPSHOT.modifiedAt),
    ).toEqual({ kind: 'stale' })
    expect(
      decideApply(cancelled, { ...sameSecond, status: 'request' }, later, null),
    ).toEqual({ kind: 'stale' })
    // A later second is a real reinstatement.
    expect(
      applied(decideApply(cancelled, change({}), later, null)).stay.status,
    ).toBe('confirmed')
  })

  test('a fresh read from Beds24 of the same second is the truth, a reinstatement included (D4)', () => {
    const cancelled: StayFacts = {
      ...stored(),
      status: 'cancelled',
      beds24Status: 'cancelled',
      cancelledAt: now(),
    }
    const read = { ...SNAPSHOT, status: 'confirmed' as const }
    const decision = applied(
      decideApply(
        cancelled,
        read,
        { ...later, freshRead: true },
        SNAPSHOT.modifiedAt,
      ),
    )
    expect(decision.stay.status).toBe('confirmed')
    expect(decision.stay.cancelledAt).toBeNull()
    // An older read is still stale.
    expect(
      decideApply(
        cancelled,
        read,
        { ...later, freshRead: true },
        new Date(SNAPSHOT.modifiedAt.getTime() + 1_000),
      ),
    ).toEqual({ kind: 'stale' })
  })
})

describe('decideApply: a cancelled booking is not news (D5)', () => {
  test.each([
    ['an unknown room', { roomId: 5 }],
    ['another property', { propertyId: 1 }],
  ])(
    'a booking first seen cancelled in %s is ignored quietly',
    (_label, where) => {
      expect(
        decideApply(
          null,
          { ...SNAPSHOT, status: 'cancelled', ...where },
          CONTEXT,
          null,
        ),
      ).toEqual({
        kind: 'ignored',
        reason: 'cancelled_before_seen',
        alertOwner: false,
      })
    },
  )

  test.each([
    ['an unknown room', { roomId: 5 }],
    ['another property', { propertyId: 1 }],
  ])(
    'a stay cancelled in %s is cancelled, keeping its room and apartment',
    (_label, where) => {
      const stay = stored()
      const decision = applied(
        decideApply(
          stay,
          change({ status: 'cancelled', ...where }),
          later,
          null,
        ),
      )
      expect(decision.stay).toMatchObject({
        status: 'cancelled',
        apartmentId: stay.apartmentId,
        beds24RoomId: stay.beds24RoomId,
      })
    },
  )
})

describe('decideApply: a stay whose personal data was purged', () => {
  const purgedCancelled = (): StayFacts => ({
    ...stored(),
    status: 'cancelled',
    leadName: null,
    otaReference: null,
  })
  const purgedContext = { ...later, existingPurged: true }

  test('a message with the same status does not bring the lead name or OTA reference back', () => {
    const existing = purgedCancelled()

    const decision = applied(
      decideApply(
        existing,
        change({ status: 'cancelled', leadName: 'Ivana Petrova' }),
        purgedContext,
        null,
      ),
    )

    expect(decision.stay).toMatchObject({ leadName: null, otaReference: null })
    expect(decision.changes).toEqual([])
  })

  test('a reinstatement writes them again', () => {
    const decision = applied(
      decideApply(purgedCancelled(), change({}), purgedContext, null),
    )

    expect(decision.stay).toMatchObject({
      leadName: 'Ivana Petrova',
      otaReference: 'HMABC123',
    })
    expect(decision.changes.map((c) => c.type)).toContain('reinstated')
  })

  test('a stay that was not purged takes them as before', () => {
    const decision = applied(
      decideApply(
        purgedCancelled(),
        change({ status: 'cancelled' }),
        later,
        null,
      ),
    )

    expect(decision.stay).toMatchObject({
      leadName: 'Ivana Petrova',
      otaReference: 'HMABC123',
    })
  })
})
