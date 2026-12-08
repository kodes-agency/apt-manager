import { describe, expect, test } from 'vitest'
import { PERSONAL_STAY_FIELDS, decideApply, eventRecordOf } from './apply'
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

describe('decideApply: dates, room, guests', () => {
  test('changed dates give new times and say what moved', () => {
    const decision = applied(
      decideApply(
        stored(),
        change({ arrival: '2027-01-11', departure: '2027-01-14' }),
        later,
        null,
      ),
    )
    expect(decision.stay.checkInAt).toEqual(new Date('2027-01-11T13:00:00Z'))
    expect(decision.stay.checkOutAt).toEqual(new Date('2027-01-14T09:00:00Z'))
    expect(decision.changes).toEqual([
      {
        type: 'dates_changed',
        from: { arrivalOn: '2027-01-10', departureOn: '2027-01-12' },
        to: { arrivalOn: '2027-01-11', departureOn: '2027-01-14' },
        timesOverrideDropped: false,
      },
    ])
  })

  test('an owner time override survives a sync without date changes', () => {
    const early = new Date('2027-01-10T09:00:00Z')
    const overridden = { ...stored(), checkInAt: early, timesOverridden: true }
    const decision = applied(
      decideApply(overridden, change({ numAdult: 1 }), later, null),
    )
    expect(decision.stay.checkInAt).toEqual(early)
    expect(decision.stay.timesOverridden).toBe(true)
  })

  test('a date change drops the owner time override, and says so', () => {
    const overridden = {
      ...stored(),
      checkInAt: new Date('2027-01-10T09:00:00Z'),
      timesOverridden: true,
    }
    const decision = applied(
      decideApply(overridden, change({ departure: '2027-01-13' }), later, null),
    )
    expect(decision.stay.timesOverridden).toBe(false)
    expect(decision.stay.checkInAt).toEqual(new Date('2027-01-10T13:00:00Z'))
    expect(decision.changes).toEqual([
      expect.objectContaining({
        type: 'dates_changed',
        timesOverrideDropped: true,
      }),
    ])
  })

  test.each([
    ['A10 → A11', 761494, 761495, 'apt-a10', 'apt-a11'],
    ['unassigned → A10', 761531, 761494, null, 'apt-a10'],
    ['A11 → unassigned', 761495, 761531, 'apt-a11', null],
  ] as const)('room moved %s', (_label, fromRoom, toRoom, from, to) => {
    const decision = applied(
      decideApply(
        stored({ roomId: fromRoom }),
        change({ roomId: toRoom }),
        later,
        null,
      ),
    )
    expect(decision.stay.apartmentId).toBe(to)
    expect(decision.stay.beds24RoomId).toBe(toRoom)
    expect(decision.changes).toEqual([{ type: 'room_moved', from, to }])
  })

  test('guest counts changed', () => {
    const decision = applied(
      decideApply(stored(), change({ numAdult: 3, numChild: 0 }), later, null),
    )
    expect(decision.changes).toEqual([
      {
        type: 'guests_count_changed',
        from: { numAdult: 2, numChild: 1 },
        to: { numAdult: 3, numChild: 0 },
      },
    ])
  })

  test('several changes at once come in a fixed order', () => {
    const decision = applied(
      decideApply(
        stored({ status: 'request' }),
        change({
          status: 'confirmed',
          roomId: 761495,
          departure: '2027-01-13',
          numChild: 2,
          subStatus: 'noShow',
          leadName: 'Ivana Georgieva',
        }),
        later,
        null,
      ),
    )
    expect(decision.changes.map((c) => c.type)).toEqual([
      'confirmed',
      'dates_changed',
      'room_moved',
      'guests_count_changed',
      'no_show_marked',
      'lead_name_changed',
    ])
  })

  test('the snapshot and the existing stay are not mutated', () => {
    const existing = Object.freeze(stored())
    const snapshot = Object.freeze(change({ numAdult: 5 }))
    expect(() => decideApply(existing, snapshot, later, null)).not.toThrow()
    expect(existing.numAdult).toBe(2)
  })
})

describe('decideApply: no-show and personal fields', () => {
  test('Beds24 marks and clears a no-show', () => {
    const marked = applied(
      decideApply(stored(), change({ subStatus: 'noShow' }), later, null),
    )
    expect(marked.stay.noShowAt).toEqual(nextDay())
    expect(marked.changes).toEqual([{ type: 'no_show_marked' }])

    const cleared = applied(
      decideApply(marked.stay, change({ subStatus: null }, 10), later, null),
    )
    expect(cleared.stay.noShowAt).toBeNull()
    expect(cleared.stay.noShowBy).toBeNull()
    expect(cleared.changes).toEqual([{ type: 'no_show_cleared' }])
  })

  test("the owner's own no-show mark is not cleared by a sync", () => {
    const ownerMarked = {
      ...stored(),
      noShowAt: now(),
      noShowBy: 'owner' as const,
    }
    const decision = applied(
      decideApply(ownerMarked, change({ numAdult: 1 }), later, null),
    )
    expect(decision.stay.noShowAt).toEqual(now())
    expect(decision.stay.noShowBy).toBe('owner')
  })

  test('owner marks, Beds24 marks and then clears: the owner mark stays (D17, L1)', () => {
    const ownerMarked = {
      ...stored(),
      noShowAt: now(),
      noShowBy: 'owner' as const,
    }
    const marked = applied(
      decideApply(ownerMarked, change({ subStatus: 'noShow' }), later, null),
    )
    expect(marked.stay).toMatchObject({ noShowAt: now(), noShowBy: 'owner' })
    expect(marked.changes).toEqual([])

    const cleared = applied(
      decideApply(marked.stay, change({ subStatus: null }, 10), later, null),
    )
    expect(cleared.stay).toMatchObject({ noShowAt: now(), noShowBy: 'owner' })
    expect(cleared.changes).toEqual([])
  })

  test('a changed lead name is reported without the name', () => {
    const decision = applied(
      decideApply(stored(), change({ leadName: 'Maria Ivanova' }), later, null),
    )
    expect(decision.stay.leadName).toBe('Maria Ivanova')
    expect(decision.changes).toEqual([{ type: 'lead_name_changed' }])
    expect(JSON.stringify(decision.changes)).not.toContain('Maria')
    expect(JSON.stringify(decision.changes)).not.toContain('Ivana')
  })

  test('a missing lead name keeps the stored one', () => {
    const decision = applied(
      decideApply(stored(), change({ leadName: null }), later, null),
    )
    expect(decision.stay.leadName).toBe('Ivana Petrova')
    expect(decision.changes).toEqual([])
  })

  test('the lead name is the personal field (stored encrypted, never logged)', () => {
    expect(PERSONAL_STAY_FIELDS).toEqual(['leadName'])
  })
})

describe('eventRecordOf', () => {
  test('maps each decision to the beds24_event outcome and note', () => {
    expect(eventRecordOf(decideApply(null, SNAPSHOT, CONTEXT, null))).toEqual({
      outcome: 'applied',
      note: null,
    })
    expect(eventRecordOf({ kind: 'stale' })).toEqual({
      outcome: 'stale',
      note: null,
    })
    expect(
      eventRecordOf({
        kind: 'ignored',
        reason: 'unknown_room',
        alertOwner: true,
      }),
    ).toEqual({ outcome: 'ignored', note: 'unknown_room' })
  })
})
