import { describe, expect, test } from 'vitest'
import {
  SETTINGS,
  STAY_END,
  STAY_START,
  at,
  digitsSource,
  makeGrant,
  makeStay,
} from './test-fixtures.test-support'
import { planNewDoorCode, planGrant, takenPinsOn } from './plan-grant'
import type { NewDoorCodeInput } from './plan-grant'

const NOW = at('2027-01-09T10:00:00Z')
const WINDOW = { startsAt: STAY_START, endsAt: STAY_END }
const rules = {
  protectHours: SETTINGS.protectHours,
  deleteAttempts: SETTINGS.deleteAttempts,
}

describe('takenPinsOn', () => {
  test('counts PINs that may be on the keypad, not those of finished grants or other keypads', () => {
    const grants = [
      makeGrant({ id: 'a', status: 'confirmed', pin: '111222' }),
      makeGrant({ id: 'b', status: 'revoke_unverified', pin: '333444' }),
      makeGrant({ id: 'c', status: 'failed', pin: '555666' }),
      makeGrant({ id: 'd', status: 'revoked', pin: '777888' }),
      makeGrant({ id: 'e', status: 'expired', pin: '999000' }),
      makeGrant({
        id: 'f',
        status: 'confirmed',
        pin: '121314',
        deviceId: 'dev-a11',
      }),
      makeGrant({ id: 'g', status: 'confirmed', pin: null }),
    ]
    expect([...takenPinsOn('dev-a10', grants)].sort()).toEqual([
      '111222',
      '333444',
      '555666',
    ])
  })
})

describe('planGrant', () => {
  const base = {
    id: 'new-1',
    stay: { id: 'stay-1', shortId: 'k7qx' },
    target: {
      accessPointId: 'ap-a10-door',
      apartmentId: 'apt-a10',
      deviceId: 'dev-a10',
      window: WINDOW,
    },
    replaced: null,
    usedKeyNames: [],
    takenPins: new Set<string>(),
    prefix: 'aptm-d-',
    pinLength: 6,
    protectHours: 48,
    random: digitsSource('902731'),
    now: NOW,
  }

  test('reports a bad PIN length instead of planning', () => {
    expect(planGrant({ ...base, pinLength: 4 })).toEqual({
      ok: false,
      error: 'invalid_length',
    })
  })

  test('a new PIN on the same door never equals the old, still listed PIN', () => {
    const replaced = makeGrant({
      firstShownAt: at('2027-01-05T10:00:00Z'),
      pin: '902731',
    })
    const result = planGrant({
      ...base,
      replaced,
      takenPins: new Set(['902731']),
      random: digitsSource('902731480215'),
    })
    expect(result.ok && result.value.grant.pin).toBe('480215')
  })
})

describe('planNewDoorCode (decision 98)', () => {
  const shown = makeGrant({
    status: 'confirmed',
    attempts: 1,
    firstShownAt: at('2027-01-05T10:00:00Z'),
    chatSentAt: at('2027-01-05T10:05:00Z'),
  })

  function input(over: Partial<NewDoorCodeInput> = {}): NewDoorCodeInput {
    return {
      current: shown,
      stay: makeStay(),
      grants: [shown],
      window: WINDOW,
      id: 'new-1',
      prefix: 'aptm-d-',
      pinLength: 6,
      rules,
      random: digitsSource('480215' + '902731'),
      now: NOW,
      ...over,
    }
  }

  test('revokes the old code even though it is protected, and plans a new one with a different PIN', () => {
    const result = planNewDoorCode(input())
    expect(result).toEqual({
      ok: true,
      value: {
        retire: {
          grantId: 'grant-1',
          event: { type: 'revoke', at: NOW, reason: 'new_code' },
        },
        plan: {
          id: 'new-1',
          stayId: 'stay-1',
          accessPointId: 'ap-a10-door',
          apartmentId: 'apt-a10',
          deviceId: 'dev-a10',
          replacesGrantId: 'grant-1',
          providerKeyName: 'aptm-d-k7qx-2',
          pin: '902731',
          startsAt: STAY_START,
          endsAt: STAY_END,
        },
      },
    })
  })

  test('a never-sent grant is cancelled instead', () => {
    const planned = makeGrant()
    const result = planNewDoorCode(
      input({ current: planned, grants: [planned] }),
    )
    expect(result.ok && result.value.retire.event).toEqual({
      type: 'not_needed',
      at: NOW,
      reason: 'new_code',
    })
  })

  test('a finished grant cannot be replaced this way', () => {
    const revoked = makeGrant({ status: 'revoked', attempts: 1 })
    const result = planNewDoorCode(
      input({ current: revoked, grants: [revoked] }),
    )
    expect(result).toMatchObject({
      ok: false,
      error: { kind: 'illegal_transition', from: 'revoked' },
    })
  })
})
