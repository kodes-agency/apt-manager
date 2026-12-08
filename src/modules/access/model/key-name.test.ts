import { describe, expect, test } from 'vitest'
import { stayShortId } from '#/shared/ids'
import {
  isOwnCode,
  keyNumberOf,
  nextKeyName,
  providerKeyName,
} from './key-name'

const PREFIX = 'aptm-d-'

describe('providerKeyName', () => {
  test('is <prefix><stay short id>-<n>', () => {
    expect(providerKeyName(PREFIX, 'k7qx', 1)).toBe('aptm-d-k7qx-1')
  })

  test('a short id from stayShortId is accepted', () => {
    expect(providerKeyName(PREFIX, stayShortId(84512307), 2)).toBe(
      'aptm-d-1ebe43-2',
    )
  })

  // A key name is listed by SwitchBot, logged and shown in its app: it must never carry personal data.
  test.each([
    'Ivan Petrov',
    'K7QX',
    '',
    'k7qx-1',
    'ivan.petrov@example.com',
    '123456789012',
  ])('refuses %j as a short id, without echoing it', (shortId) => {
    expect(() => providerKeyName(PREFIX, shortId, 1)).toThrow(RangeError)
    expect(() => providerKeyName(PREFIX, shortId, 1)).not.toThrow(
      shortId.length > 0 ? shortId : /^$/u,
    )
  })

  test('refuses a number that is not a positive whole number', () => {
    expect(() => providerKeyName(PREFIX, 'k7qx', 0)).toThrow(RangeError)
    expect(() => providerKeyName(PREFIX, 'k7qx', 1.5)).toThrow(RangeError)
  })

  test('nextKeyName checks the short id too', () => {
    expect(() => nextKeyName(PREFIX, 'Ivan', [])).toThrow(RangeError)
  })
})

describe('keyNumberOf', () => {
  test('reads n back from a name of this stay', () => {
    expect(keyNumberOf('aptm-d-k7qx-12', PREFIX, 'k7qx')).toBe(12)
  })

  test('ignores another stay, another prefix or a malformed name', () => {
    expect(keyNumberOf('aptm-d-k7qy-1', PREFIX, 'k7qx')).toBeNull()
    expect(keyNumberOf('aptm-p-k7qx-1', PREFIX, 'k7qx')).toBeNull()
    expect(keyNumberOf('aptm-d-k7qx-x', PREFIX, 'k7qx')).toBeNull()
    expect(keyNumberOf('aptm-d-k7qx-1-2', PREFIX, 'k7qx')).toBeNull()
  })
})

describe('nextKeyName', () => {
  test('the first grant of a stay is -1', () => {
    expect(nextKeyName(PREFIX, 'k7qx', [])).toBe('aptm-d-k7qx-1')
  })

  test('never reuses a number, even of a revoked or cancelled grant', () => {
    expect(
      nextKeyName(PREFIX, 'k7qx', ['aptm-d-k7qx-1', 'aptm-d-k7qx-3']),
    ).toBe('aptm-d-k7qx-4')
  })
})

describe('isOwnCode', () => {
  test("only names with this environment's prefix are ours", () => {
    expect(isOwnCode('aptm-d-k7qx-1', PREFIX)).toBe(true)
    expect(isOwnCode('aptm-p-k7qx-1', PREFIX)).toBe(false)
    expect(isOwnCode('spike-test-1', PREFIX)).toBe(false)
    expect(isOwnCode('Cleaner', PREFIX)).toBe(false)
  })

  test("an empty prefix claims nothing (it would otherwise match the owner's own codes)", () => {
    expect(isOwnCode('Cleaner', '')).toBe(false)
  })
})
