import { describe, expect, test } from 'vitest'
import { at, makeGrant } from './test-fixtures.test-support'
import {
  KEYPAD_CODE_LIMIT,
  isCleanupDue,
  keypadSignals,
  planDailyCleanup,
} from './cleanup'
import type { ProviderCode } from '../provider'

const NOW = at('2027-01-10T01:30:00Z') // 03:30 Sofia

const code = (
  id: string,
  name: string,
  status: ProviderCode['status'] = 'normal',
): ProviderCode => ({
  id,
  name,
  status,
  pin: null,
})

describe('isCleanupDue', () => {
  test('at most once per Sofia day', () => {
    expect(isCleanupDue(null, NOW)).toBe(true)
    expect(isCleanupDue(at('2027-01-09T22:30:00Z'), NOW)).toBe(false) // 00:30 Sofia, same day
    expect(isCleanupDue(at('2027-01-09T21:59:00Z'), NOW)).toBe(true) // 23:59 Sofia the day before
  })
})

describe('planDailyCleanup', () => {
  const grants = [
    makeGrant({
      id: 'live',
      status: 'confirmed',
      providerKeyName: 'aptm-d-k7qx-1',
    }),
    makeGrant({
      id: 'revoking',
      status: 'revoking',
      providerKeyName: 'aptm-d-k7qx-2',
    }),
    makeGrant({
      id: 'unverified',
      status: 'revoke_unverified',
      providerKeyName: 'aptm-d-k7qx-3',
    }),
    makeGrant({
      id: 'done',
      status: 'expired',
      providerKeyName: 'aptm-d-AB12-1',
    }),
    makeGrant({
      id: 'failed',
      status: 'failed',
      providerKeyName: 'aptm-d-CD34-1',
    }),
  ]
  const list = [
    code('1', 'aptm-d-k7qx-1'),
    code('2', 'aptm-d-k7qx-2'),
    code('3', 'aptm-d-k7qx-3'),
    code('4', 'aptm-d-AB12-1', 'expired'),
    code('5', 'aptm-d-CD34-1'),
    code('6', 'aptm-d-ZZZZ-1'),
    code('7', 'Cleaner'),
    code('8', 'spike-test-1', 'expired'),
    code('9', 'aptm-p-k7qx-1', 'expired'),
  ]

  test("deletes expired and orphan codes with this environment's prefix, once each", () => {
    const result = planDailyCleanup({
      codes: new Map([['dev-a10', list]]),
      grants,
      prefix: 'aptm-d-',
      now: NOW,
      lastCleanupAt: null,
    })
    expect(result).toEqual([
      { deviceId: 'dev-a10', providerCodeId: '4' },
      { deviceId: 'dev-a10', providerCodeId: '5' },
      { deviceId: 'dev-a10', providerCodeId: '6' },
    ])
  })

  test('does nothing when it already ran today', () => {
    const result = planDailyCleanup({
      codes: new Map([['dev-a10', list]]),
      grants,
      prefix: 'aptm-d-',
      now: NOW,
      lastCleanupAt: at('2027-01-09T23:00:00Z'),
    })
    expect(result).toEqual([])
  })

  test('an empty prefix deletes nothing', () => {
    const result = planDailyCleanup({
      codes: new Map([['dev-a10', list]]),
      grants: [],
      prefix: '',
      now: NOW,
      lastCleanupAt: null,
    })
    expect(result).toEqual([])
  })
})

describe('keypadSignals', () => {
  test('alerts when the listed codes reach 80% of the keypad limit', () => {
    expect(KEYPAD_CODE_LIMIT).toBe(100)
    const many = (n: number) =>
      Array.from({ length: n }, (_, i) => code(String(i), `c${i}`))
    expect(keypadSignals(new Map([['dev-a10', many(79)]]))).toEqual([])
    expect(keypadSignals(new Map([['dev-a10', many(80)]]))).toEqual([
      {
        kind: 'keypad_nearly_full',
        deviceId: 'dev-a10',
        codeCount: 80,
        codeLimit: 100,
      },
    ])
  })
})
