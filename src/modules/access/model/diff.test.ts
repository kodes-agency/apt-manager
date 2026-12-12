import { describe, expect, test } from 'vitest'
import {
  A10,
  A10_DOOR,
  A11,
  A11_DOOR,
  LOCKBOX,
  SETTINGS,
  TIMES,
  STAY_END,
  STAY_START,
  at,
  digitsSource,
  makeGrant,
  makeStay,
} from './test-fixtures.test-support'
import { diffGrants } from './diff'
import type { DiffInput } from './diff'
import type { Grant } from './types'

const IN_LEAD = at('2027-01-09T10:00:00Z') // inside the 48 h lead and the 48 h protection
const FAR = at('2027-01-01T10:00:00Z') // a week before arrival
const SHOWN = at('2027-01-01T09:00:00Z')

function run(over: Partial<DiffInput> = {}) {
  let n = 0
  return diffGrants({
    stays: [makeStay()],
    accessPoints: [A10_DOOR, A11_DOOR, LOCKBOX],
    grants: [],
    settings: SETTINGS,
    now: IN_LEAD,
    prefix: 'aptm-d-',
    random: digitsSource('902731'),
    newId: () => `new-${(n += 1)}`,
    ...over,
  })
}

const confirmed = (over: Partial<Grant> = {}) =>
  makeGrant({ status: 'confirmed', attempts: 1, providerKeyId: '17', ...over })

describe('planning new grants', () => {
  test('extending an in-house stay holds a PIN sent only by chat and urgently flags its replacement', () => {
    const now = at('2027-01-11T09:00:00Z')
    const stay = makeStay({
      checkInStatus: 'completed',
      departureOn: '2027-01-14',
    })
    const old = confirmed({ chatSentAt: IN_LEAD })
    const result = run({ stays: [stay], grants: [old], now })
    expect(result.actions).toMatchObject([
      { kind: 'transition', grantId: old.id, event: { type: 'hold' } },
      { kind: 'plan', pinChange: { replacedGrantId: old.id, urgent: true } },
    ])
    expect(result.signals.map((s) => s.kind)).not.toContain('code_unconfirmed')
  })

  test('a missing code is planned with a fresh PIN and the first key name', () => {
    expect(run().actions).toEqual([
      {
        kind: 'plan',
        grant: {
          id: 'new-1',
          stayId: 'stay-1',
          accessPointId: A10_DOOR.id,
          apartmentId: A10,
          deviceId: 'dev-a10',
          replacesGrantId: null,
          providerKeyName: 'aptm-d-k7qx-1',
          pin: '902731',
          startsAt: STAY_START,
          endsAt: STAY_END,
        },
        pinChange: null,
      },
    ])
  })

  test('nothing is planned before the lead time', () => {
    expect(run({ now: FAR }).actions).toEqual([])
  })

  test('a live grant with the right window needs nothing', () => {
    expect(run({ grants: [confirmed()] }).actions).toEqual([])
  })

  test('key numbers are never reused, also after a cancelled grant', () => {
    const old = makeGrant({
      id: 'g0',
      status: 'cancelled',
      providerKeyName: 'aptm-d-k7qx-1',
    })
    const plan = run({ grants: [old] }).actions[0]
    expect(plan).toMatchObject({
      kind: 'plan',
      grant: { providerKeyName: 'aptm-d-k7qx-2' },
    })
  })

  test('a PIN another live code on that keypad has is not given out again', () => {
    const other = confirmed({
      id: 'other',
      stayId: 'stay-0',
      pin: '902731',
      startsAt: at('2027-01-05T13:00:00Z'),
      endsAt: at('2027-01-10T09:00:00Z'),
    })
    const stay0 = makeStay({
      id: 'stay-0',
      shortId: 'AAAA',
      arrivalOn: '2027-01-05',
      departureOn: '2027-01-10',
    })
    const result = run({
      stays: [stay0, makeStay()],
      grants: [other],
      random: digitsSource('902731480215'),
    })
    expect(result.actions).toEqual([
      expect.objectContaining({
        kind: 'plan',
        grant: expect.objectContaining({ pin: '480215' }),
      }),
    ])
  })

  test('a failed grant is not replanned automatically; it waits for the owner and signals', () => {
    const failed = makeGrant({ status: 'failed', attempts: 5 })
    const result = run({ grants: [failed] })
    expect(result.actions).toEqual([])
    expect(result.signals).toContainEqual({
      kind: 'code_failed',
      stayId: 'stay-1',
      accessPointId: A10_DOOR.id,
      grantId: 'grant-1',
    })
  })

  test('a grant the owner revoked is not replanned behind their back', () => {
    const revoked = makeGrant({
      status: 'revoked',
      attempts: 1,
      revokeReason: 'owner',
    })
    expect(run({ grants: [revoked] }).actions).toEqual([])
  })

  test('the owner block holds whatever the window does: a later check-out plans nothing (decision 118)', () => {
    const revoked = makeGrant({
      status: 'revoked',
      attempts: 1,
      revokeReason: 'owner',
    })
    const later = makeStay({
      override: { checkOutAt: at('2027-01-12T12:00:00Z') },
    })
    expect(run({ stays: [later], grants: [revoked] }).actions).toEqual([])
  })

  test('a code the owner made after the block, retired since by a date change, lifts it: the new dates get a code', () => {
    const revoked = makeGrant({
      status: 'revoked',
      attempts: 1,
      revokeReason: 'owner',
    })
    const renewed = makeGrant({
      id: 'g2',
      providerKeyName: 'aptm-d-k7qx-2',
      status: 'revoked',
      attempts: 1,
      revokeReason: 'dates_changed',
      createdAt: at('2027-01-08T14:00:00Z'),
    })
    const later = makeStay({
      override: { checkOutAt: at('2027-01-12T12:00:00Z') },
    })
    expect(run({ stays: [later], grants: [revoked, renewed] }).actions).toEqual(
      [expect.objectContaining({ kind: 'plan' })],
    )
  })

  test('once the owner made a new code for that door, the owner-revoked one no longer hides its unconfirmed alert', () => {
    const revoked = makeGrant({
      status: 'revoked',
      attempts: 1,
      revokeReason: 'owner',
    })
    const fresh = makeGrant({
      id: 'g2',
      providerKeyName: 'aptm-d-k7qx-2',
      status: 'creating',
      attempts: 1,
      lastAttemptAt: at('2027-01-08T09:00:00Z'),
      createdAt: at('2027-01-08T09:00:00Z'),
    })
    const late = at('2027-01-10T12:00:00Z')
    const result = run({ grants: [revoked, fresh], now: late })
    expect(result.actions).toEqual([])
    expect(result.signals).toContainEqual({
      kind: 'code_unconfirmed',
      stayId: 'stay-1',
      accessPointId: A10_DOOR.id,
    })
  })

  test('a grant whose stay was not passed in is left alone', () => {
    expect(run({ stays: [], grants: [confirmed()] }).actions).toEqual([])
  })

  test('check-in times not set: existing grants are left alone', () => {
    const stay = makeStay({ times: { ...TIMES, checkOutTime: null } })
    expect(run({ stays: [stay], grants: [confirmed()] }).actions).toEqual([])
  })

  // Missing times only stop us from judging the window; a cancellation, a no-show or a room move is still clear.
  test.each([
    ['cancelled', { status: 'cancelled' as const }],
    ['no_show', { noShowAt: at('2027-01-09T09:00:00Z') }],
    ['room_changed', { apartmentId: A11 }],
  ])(
    'times not set (or an invalid override) do not save the code of a stay that is no longer wanted: %s',
    (reason, change) => {
      const unset = makeStay({
        ...change,
        times: { ...TIMES, checkInTime: null },
      })
      const invalid = makeStay({
        ...change,
        override: { checkOutAt: at('2027-01-10T12:00:00Z') },
      })
      for (const stay of [unset, invalid]) {
        expect(
          run({ stays: [stay], grants: [confirmed()] }).actions,
        ).toContainEqual({
          kind: 'transition',
          grantId: 'grant-1',
          event: { type: 'revoke', at: IN_LEAD, reason },
        })
      }
    },
  )
})

describe('ending and cancelling', () => {
  test('a live grant at its end time expires (it is not revoked)', () => {
    const result = run({ now: STAY_END, grants: [confirmed()] })
    expect(result.actions).toEqual([
      {
        kind: 'transition',
        grantId: 'grant-1',
        event: { type: 'ended', at: STAY_END },
      },
    ])
  })

  test('cancellation revokes a code never shown', () => {
    const result = run({
      stays: [makeStay({ status: 'cancelled' })],
      grants: [confirmed()],
    })
    expect(result.actions).toEqual([
      {
        kind: 'transition',
        grantId: 'grant-1',
        event: { type: 'revoke', at: IN_LEAD, reason: 'cancelled' },
      },
    ])
  })

  test('cancellation of a never-sent grant cancels it', () => {
    const result = run({
      stays: [makeStay({ status: 'cancelled' })],
      grants: [makeGrant()],
    })
    expect(result.actions).toEqual([
      {
        kind: 'transition',
        grantId: 'grant-1',
        event: { type: 'not_needed', at: IN_LEAD, reason: 'cancelled' },
      },
    ])
  })

  test('cancellation of a shown code of a near stay holds the code and signals it', () => {
    const result = run({
      stays: [makeStay({ status: 'cancelled' })],
      grants: [confirmed({ firstShownAt: SHOWN })],
    })
    expect(result.actions).toEqual([
      {
        kind: 'transition',
        grantId: 'grant-1',
        event: { type: 'hold', at: IN_LEAD, reason: 'cancelled' },
      },
    ])
    expect(result.signals).toContainEqual({
      kind: 'held_code',
      grantId: 'grant-1',
      stayId: 'stay-1',
      overlapsAnotherStay: false,
    })
  })

  test('the held-code signal says when the old window overlaps another stay on that door (repeats until resolved)', () => {
    const resold = makeStay({
      id: 'stay-2',
      shortId: 'b2',
      arrivalOn: '2027-01-10',
      departureOn: '2027-01-11',
    })
    const result = run({
      stays: [makeStay({ status: 'cancelled' }), resold],
      grants: [confirmed({ firstShownAt: SHOWN })],
    })
    expect(result.signals).toContainEqual(
      expect.objectContaining({ kind: 'held_code', overlapsAnotherStay: true }),
    )
  })

  test('cancellation of a shown code far from the stay revokes it', () => {
    const result = run({
      now: FAR,
      stays: [makeStay({ status: 'cancelled' })],
      grants: [confirmed({ firstShownAt: SHOWN })],
    })
    expect(result.actions).toEqual([
      {
        kind: 'transition',
        grantId: 'grant-1',
        event: { type: 'revoke', at: FAR, reason: 'cancelled' },
      },
    ])
  })

  test('a no-show revokes a code never shown and holds a shown one', () => {
    const stay = makeStay({ noShowAt: IN_LEAD })
    expect(
      run({ stays: [stay], grants: [confirmed()] }).actions[0],
    ).toMatchObject({
      event: { type: 'revoke', reason: 'no_show' },
    })
    expect(
      run({ stays: [stay], grants: [confirmed({ firstShownAt: SHOWN })] })
        .actions[0],
    ).toMatchObject({
      event: { type: 'hold', reason: 'no_show' },
    })
  })

  test('a held grant stays held run after run, still signalling', () => {
    const held = confirmed({
      firstShownAt: SHOWN,
      revokeHeld: true,
      revokeReason: 'cancelled',
    })
    const result = run({
      stays: [makeStay({ status: 'cancelled' })],
      grants: [held],
    })
    expect(result.actions).toEqual([])
    expect(result.signals).toContainEqual(
      expect.objectContaining({ kind: 'held_code', grantId: 'grant-1' }),
    )
  })

  test('a held grant is released when the stay wants the same code again (cancellation undone)', () => {
    const held = confirmed({
      firstShownAt: SHOWN,
      revokeHeld: true,
      revokeReason: 'cancelled',
    })
    expect(run({ grants: [held] }).actions).toEqual([
      {
        kind: 'transition',
        grantId: 'grant-1',
        event: { type: 'unhold', at: IN_LEAD },
      },
    ])
  })

  // The partial unique index allows one live, not held grant per (stay, point); breaking it fails the whole run.
  test('a held grant that matches again is not released while a live replacement holds the slot', () => {
    // Arrival moved a day earlier while the guest held a shown code. The replacement was sent with a clamped start.
    const now = at('2027-01-10T14:00:00Z') // past the old start, so the held grant "matches" again
    const stay = makeStay({ arrivalOn: '2027-01-09' })
    const held = confirmed({
      firstShownAt: SHOWN,
      revokeHeld: true,
      revokeReason: 'dates_changed',
    })
    const replacement = confirmed({
      id: 'grant-2',
      providerKeyName: 'aptm-d-k7qx-2',
      pin: '613902',
      replacesGrantId: 'grant-1',
      startsAt: at('2027-01-09T18:01:00Z'),
      createdAt: at('2027-01-09T18:00:00Z'),
    })
    const result = run({ now, stays: [stay], grants: [held, replacement] })
    expect(result.actions).toEqual([])
    expect(result.signals).toContainEqual(
      expect.objectContaining({ kind: 'held_code', grantId: 'grant-1' }),
    )
  })

  test('two held grants that both match again: only one is released', () => {
    const now = at('2027-01-10T14:00:00Z')
    const stay = makeStay({ arrivalOn: '2027-01-09' })
    const older = confirmed({
      firstShownAt: SHOWN,
      revokeHeld: true,
      revokeReason: 'dates_changed',
    })
    const newer = confirmed({
      id: 'grant-2',
      providerKeyName: 'aptm-d-k7qx-2',
      pin: '613902',
      firstShownAt: SHOWN,
      revokeHeld: true,
      revokeReason: 'dates_changed',
      startsAt: at('2027-01-09T18:01:00Z'),
      createdAt: at('2027-01-09T18:00:00Z'),
    })
    const result = run({ now, stays: [stay], grants: [older, newer] })
    const unholds = result.actions.filter(
      (a) => a.kind === 'transition' && a.event.type === 'unhold',
    )
    expect(unholds).toEqual([
      {
        kind: 'transition',
        grantId: 'grant-2',
        event: { type: 'unhold', at: now },
      },
    ])
    expect(result.actions.filter((a) => a.kind === 'plan')).toEqual([])
  })
})

describe('changes from Beds24 and the owner', () => {
  const newWindowStay = makeStay({
    arrivalOn: '2027-01-10',
    departureOn: '2027-01-13',
  })
  const NEW_END = at('2027-01-13T09:00:00Z')

  test('date change before the code was shown: revoke the old, plan a new one with a new PIN', () => {
    const result = run({ stays: [newWindowStay], grants: [confirmed()] })
    expect(result.actions).toEqual([
      {
        kind: 'transition',
        grantId: 'grant-1',
        event: { type: 'revoke', at: IN_LEAD, reason: 'dates_changed' },
      },
      {
        kind: 'plan',
        grant: expect.objectContaining({
          replacesGrantId: 'grant-1',
          providerKeyName: 'aptm-d-k7qx-2',
          pin: '902731',
          endsAt: NEW_END,
        }),
        pinChange: null,
      },
    ])
  })

  test('date change after it was shown, near the stay: old held, new grant beside it, PIN change alert', () => {
    const result = run({
      stays: [newWindowStay],
      grants: [confirmed({ firstShownAt: SHOWN })],
    })
    expect(result.actions).toEqual([
      {
        kind: 'transition',
        grantId: 'grant-1',
        event: { type: 'hold', at: IN_LEAD, reason: 'dates_changed' },
      },
      {
        kind: 'plan',
        grant: expect.objectContaining({
          replacesGrantId: 'grant-1',
          pin: '902731',
          endsAt: NEW_END,
        }),
        pinChange: { replacedGrantId: 'grant-1', urgent: true },
      },
    ])
  })

  test('date change after it was shown, far from the stay: PIN change alert is not urgent', () => {
    const stay = makeStay({
      checkInStatus: 'completed',
      arrivalOn: '2027-01-10',
      departureOn: '2027-01-13',
    })
    const result = run({
      now: FAR,
      stays: [stay],
      grants: [confirmed({ firstShownAt: SHOWN })],
    })
    expect(result.actions[1]).toMatchObject({
      pinChange: { replacedGrantId: 'grant-1', urgent: false },
    })
  })

  test('an early check-in override recreates the code for the new window (decision 100)', () => {
    const early = at('2027-01-10T08:00:00Z')
    const stay = makeStay({ override: { checkInAt: early } })
    const result = run({ stays: [stay], grants: [confirmed()] })
    expect(result.actions).toEqual([
      expect.objectContaining({
        event: expect.objectContaining({
          type: 'revoke',
          reason: 'dates_changed',
        }),
      }),
      expect.objectContaining({
        kind: 'plan',
        grant: expect.objectContaining({ startsAt: early, endsAt: STAY_END }),
      }),
    ])
  })

  test('a grant created after its start (clamped) is not recreated', () => {
    const clamped = confirmed({ startsAt: at('2027-01-10T14:21:00Z') })
    expect(
      run({ now: at('2027-01-10T15:00:00Z'), grants: [clamped] }).actions,
    ).toEqual([])
  })

  test('room move A11 → A10 before the code was shown: A11 revoking, A10 planned', () => {
    const a11 = confirmed({
      accessPointId: A11_DOOR.id,
      apartmentId: A11,
      deviceId: 'dev-a11',
    })
    const result = run({ grants: [a11] })
    expect(result.actions).toEqual([
      {
        kind: 'transition',
        grantId: 'grant-1',
        event: { type: 'revoke', at: IN_LEAD, reason: 'room_changed' },
      },
      {
        kind: 'plan',
        grant: expect.objectContaining({
          accessPointId: A10_DOOR.id,
          deviceId: 'dev-a10',
          replacesGrantId: 'grant-1',
          pin: '902731',
        }),
        pinChange: null,
      },
    ])
  })

  test('room move after the code was shown: A11 held, A10 planned with the same PIN, no PIN alert', () => {
    const a11 = confirmed({
      accessPointId: A11_DOOR.id,
      apartmentId: A11,
      deviceId: 'dev-a11',
      firstShownAt: SHOWN,
    })
    const a11Stay = makeStay({ id: 'stay-9', shortId: 'Z9', apartmentId: A11 })
    // The other guest now booked into A11 already has their own code there.
    const theirs = confirmed({
      id: 'g9',
      stayId: 'stay-9',
      accessPointId: A11_DOOR.id,
      apartmentId: A11,
      deviceId: 'dev-a11',
      providerKeyName: 'aptm-d-Z9-1',
      pin: '305718',
    })
    const result = run({
      stays: [makeStay(), a11Stay],
      grants: [a11, theirs],
    })
    expect(result.actions).toEqual([
      {
        kind: 'transition',
        grantId: 'grant-1',
        event: { type: 'hold', at: IN_LEAD, reason: 'room_changed' },
      },
      {
        kind: 'plan',
        grant: expect.objectContaining({
          accessPointId: A10_DOOR.id,
          pin: '480215',
          replacesGrantId: 'grant-1',
        }),
        pinChange: null,
      },
    ])
    expect(result.signals).toContainEqual(
      expect.objectContaining({
        kind: 'held_code',
        grantId: 'grant-1',
        overlapsAnotherStay: true,
      }),
    )
  })

  test('room move after it was shown, PIN already taken on the new door: new PIN and a PIN alert', () => {
    const a11 = confirmed({
      accessPointId: A11_DOOR.id,
      apartmentId: A11,
      deviceId: 'dev-a11',
      firstShownAt: SHOWN,
    })
    const extraTakenPins = new Map([['dev-a10', new Set(['480215'])]])
    const result = run({ grants: [a11], extraTakenPins })
    expect(result.actions[1]).toMatchObject({
      grant: { pin: '902731' },
      pinChange: { replacedGrantId: 'grant-1', urgent: true },
    })
  })

  test('a stay moved into the virtual room loses its code and raises the unassigned signal', () => {
    const result = run({
      stays: [makeStay({ apartmentId: null })],
      grants: [confirmed()],
    })
    expect(result.actions).toEqual([
      {
        kind: 'transition',
        grantId: 'grant-1',
        event: { type: 'revoke', at: IN_LEAD, reason: 'room_changed' },
      },
    ])
    expect(result.signals).toContainEqual({
      kind: 'stay_unassigned',
      stayId: 'stay-1',
    })
  })
})

describe('alerts carried as signals', () => {
  test('code unconfirmed at arrival minus access.alert_hours', () => {
    const creating = makeGrant({
      status: 'creating',
      attempts: 1,
      createdAt: at('2027-01-08T13:00:00Z'),
    })
    expect(
      run({ now: at('2027-01-09T12:59:00Z'), grants: [creating] }).signals,
    ).toEqual([])
    expect(
      run({ now: at('2027-01-09T13:00:00Z'), grants: [creating] }).signals,
    ).toEqual([
      {
        kind: 'code_unconfirmed',
        stayId: 'stay-1',
        accessPointId: A10_DOOR.id,
      },
    ])
  })

  test('late booking: code unconfirmed 15 minutes after the grant was first created', () => {
    const created = at('2027-01-10T08:00:00Z')
    const creating = makeGrant({
      status: 'creating',
      attempts: 1,
      createdAt: created,
    })
    expect(
      run({ now: at('2027-01-10T08:14:00Z'), grants: [creating] }).signals,
    ).toEqual([])
    expect(
      run({ now: at('2027-01-10T08:15:00Z'), grants: [creating] }).signals,
    ).toHaveLength(1)
  })

  test('a confirmed code raises nothing', () => {
    expect(
      run({ now: at('2027-01-10T08:15:00Z'), grants: [confirmed()] }).signals,
    ).toEqual([])
  })

  test('revoke unverified: says whether its window overlaps another stay on that door (alerts decides urgency)', () => {
    const unverified = makeGrant({
      status: 'revoke_unverified',
      attempts: 1,
      deleteAttempts: 3,
      revokeReason: 'cancelled',
    })
    const cancelled = makeStay({ status: 'cancelled' })
    expect(run({ stays: [cancelled], grants: [unverified] }).signals).toEqual([
      {
        kind: 'revoke_unverified',
        grantId: 'grant-1',
        stayId: 'stay-1',
        overlapsAnotherStay: false,
      },
    ])
    const resold = makeStay({
      id: 'stay-2',
      shortId: 'b2',
      arrivalOn: '2027-01-11',
      departureOn: '2027-01-14',
    })
    expect(
      run({ stays: [cancelled, resold], grants: [unverified] }).signals,
    ).toContainEqual(
      expect.objectContaining({
        kind: 'revoke_unverified',
        overlapsAnotherStay: true,
      }),
    )
  })
})
