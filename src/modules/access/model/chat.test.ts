import { describe, expect, test } from 'vitest'
import {
  A10_DOOR,
  A11,
  A11_DOOR,
  STAY_END,
  STAY_START,
  at,
  makeGrant,
  makePoint,
  makeStay,
} from './test-fixtures.test-support'
import { chatDecision, hasPlatformChat } from './chat'
import type { AccessStay, Grant } from './types'
import type { StayChannel } from '#/modules/stays'

const NOW = at('2027-01-09T10:00:00Z')
const confirmed = (over: Partial<Grant> = {}) =>
  makeGrant({ status: 'confirmed', attempts: 1, providerKeyId: '17', ...over })

const WINDOW = { startsAt: STAY_START, endsAt: STAY_END }
const ENTRANCE_KEYPAD = makePoint({
  id: 'ap-ent',
  apartmentId: null,
  kind: 'building_entrance',
  providerDeviceId: 'dev-ent',
  sortOrder: 1,
})
const POINTS = [A10_DOOR, A11_DOOR, ENTRANCE_KEYPAD]

function decide(
  grant: Grant,
  stayGrants: readonly Grant[] = [grant],
  checkInStatus: 'not_started' | 'completed' | 'released' = 'completed',
  now = NOW,
  stay: AccessStay = makeStay({ checkInStatus }),
  channel: StayChannel = 'airbnb',
) {
  return chatDecision({
    grant,
    stayGrants,
    stay: { ...stay, checkInStatus },
    channel,
    window: WINDOW,
    accessPoints: POINTS,
    now,
  })
}

describe('door code in the platform chat (decision 94)', () => {
  test('sent once check-in is complete and the code is confirmed', () => {
    expect(decide(confirmed())).toBe('send')
  })

  test.each(['airbnb', 'booking'] as const)(
    'sent for a %s booking: the platform has a chat Beds24 can post to',
    (channel) => {
      expect(
        decide(confirmed(), undefined, 'completed', NOW, undefined, channel),
      ).toBe('send')
    },
  )

  test.each(['direct', 'vrbo', 'other'] as const)(
    'not for a %s booking: no platform chat to post to, so no send and no failure alert',
    (channel) => {
      expect(
        decide(confirmed(), undefined, 'completed', NOW, undefined, channel),
      ).toBe('not_wanted')
    },
  )

  test('not before check-in is complete', () => {
    expect(decide(confirmed(), undefined, 'not_started')).toBe(
      'check_in_not_complete',
    )
  })

  test('not for a released stay: the owner sends the code with the ready message', () => {
    expect(decide(confirmed(), undefined, 'released')).toBe(
      'check_in_not_complete',
    )
  })

  test('not before the code is confirmed', () => {
    expect(decide(makeGrant({ status: 'creating', attempts: 1 }))).toBe(
      'not_confirmed',
    )
  })

  test('never twice', () => {
    expect(decide(confirmed({ chatSentAt: at('2027-01-09T09:00:00Z') }))).toBe(
      'already_sent',
    )
  })

  test('a held code is not sent', () => {
    expect(decide(confirmed({ revokeHeld: true }))).toBe('held')
  })

  test('not after the code has ended', () => {
    expect(decide(confirmed(), undefined, 'completed', STAY_END)).toBe('ended')
  })

  test('a changed code is not re-sent automatically (the owner gets a ready message)', () => {
    const old = makeGrant({
      id: 'old',
      status: 'revoking',
      revokeReason: 'dates_changed',
      chatSentAt: at('2027-01-05T10:00:00Z'),
    })
    const replacement = confirmed({
      id: 'new',
      replacesGrantId: 'old',
      providerKeyName: 'aptm-d-k7qx-2',
    })
    expect(decide(replacement, [old, replacement])).toBe('changed_code')
  })

  test('"New door code" sends the new code (decision 98)', () => {
    const old = makeGrant({
      id: 'old',
      status: 'revoking',
      revokeReason: 'new_code',
      chatSentAt: at('2027-01-05T10:00:00Z'),
    })
    const replacement = confirmed({
      id: 'new',
      replacesGrantId: 'old',
      providerKeyName: 'aptm-d-k7qx-2',
    })
    expect(decide(replacement, [old, replacement])).toBe('send')
  })

  test("a second door's first code is sent, even after the first door's code went out", () => {
    const door = confirmed({
      id: 'g-door',
      chatSentAt: at('2027-01-09T09:00:00Z'),
    })
    const entrance = confirmed({
      id: 'g-ent',
      accessPointId: ENTRANCE_KEYPAD.id,
      deviceId: 'dev-ent',
      providerKeyName: 'aptm-d-k7qx-2',
    })
    expect(decide(entrance, [door, entrance])).toBe('send')
  })

  test('a code that replaces a sent code on another door is sent (room move)', () => {
    const old = makeGrant({
      id: 'old',
      status: 'revoking',
      revokeReason: 'room_changed',
      chatSentAt: at('2027-01-05T10:00:00Z'),
    })
    const moved = confirmed({
      id: 'new',
      accessPointId: A11_DOOR.id,
      apartmentId: A11,
      deviceId: 'dev-a11',
      replacesGrantId: 'old',
    })
    const stay = makeStay({ apartmentId: A11 })
    expect(decide(moved, [old, moved], 'completed', NOW, stay)).toBe('send')
  })

  test('a code whose earlier same-door code was sent two replacements ago is a changed code', () => {
    const first = makeGrant({
      id: 'g1',
      status: 'revoked',
      revokeReason: 'dates_changed',
      chatSentAt: at('2027-01-05T10:00:00Z'),
    })
    const second = makeGrant({
      id: 'g2',
      status: 'revoked',
      revokeReason: 'dates_changed',
      replacesGrantId: 'g1',
    })
    const third = confirmed({ id: 'g3', replacesGrantId: 'g2' })
    expect(decide(third, [first, second, third])).toBe('changed_code')
  })

  test('a replacement of a code that was never sent is sent normally', () => {
    const old = makeGrant({
      id: 'old',
      status: 'revoked',
      revokeReason: 'dates_changed',
    })
    const replacement = confirmed({ id: 'new', replacesGrantId: 'old' })
    expect(decide(replacement, [old, replacement])).toBe('send')
  })
})

describe('only codes the stay still wants go out in the chat', () => {
  const grant = confirmed()

  test('not for a cancelled stay', () => {
    const stay = makeStay({ status: 'cancelled' })
    expect(decide(grant, undefined, 'completed', NOW, stay)).toBe('not_wanted')
  })

  test('not for a no-show', () => {
    const stay = makeStay({ noShowAt: at('2027-01-09T09:00:00Z') })
    expect(decide(grant, undefined, 'completed', NOW, stay)).toBe('not_wanted')
  })

  test('not for a door of another apartment (the stay moved)', () => {
    const stay = makeStay({ apartmentId: A11 })
    expect(decide(grant, undefined, 'completed', NOW, stay)).toBe('not_wanted')
  })

  test('a shared door is wanted by a placed stay of any apartment', () => {
    const entrance = confirmed({
      accessPointId: ENTRANCE_KEYPAD.id,
      deviceId: 'dev-ent',
    })
    const stay = makeStay({ apartmentId: A11 })
    expect(decide(entrance, undefined, 'completed', NOW, stay)).toBe('send')
  })

  test("not when the stay's dates changed and the code's window no longer matches", () => {
    const stay = makeStay({
      override: { checkOutAt: at('2027-01-12T12:00:00Z') },
    })
    expect(
      chatDecision({
        grant,
        stayGrants: [grant],
        stay: { ...stay, checkInStatus: 'completed' },
        channel: 'airbnb',
        window: { startsAt: STAY_START, endsAt: at('2027-01-12T12:00:00Z') },
        accessPoints: POINTS,
        now: NOW,
      }),
    ).toBe('not_wanted')
  })

  test('not when the stay has no times (no window to check against)', () => {
    expect(
      chatDecision({
        grant,
        stayGrants: [grant],
        stay: makeStay({ checkInStatus: 'completed' }),
        channel: 'airbnb',
        window: null,
        accessPoints: POINTS,
        now: NOW,
      }),
    ).toBe('not_wanted')
  })
})

describe('hasPlatformChat', () => {
  test.each([
    ['airbnb', true],
    ['booking', true],
    ['vrbo', false],
    ['direct', false],
    ['other', false],
  ] as const)('%s: %s', (channel: StayChannel, expected) => {
    expect(hasPlatformChat(channel)).toBe(expected)
  })
})
