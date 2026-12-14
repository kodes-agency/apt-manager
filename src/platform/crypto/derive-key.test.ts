import { describe, expect, test } from 'vitest'
import { deriveKey, derivedRowHashKey, rowHashKeyFromEnv } from './derive-key'

const KEY_HEX = 'ab'.repeat(32)
const key = Buffer.from(KEY_HEX, 'hex')

describe('deriveKey', () => {
  test('gives 32 bytes', () => {
    expect(deriveKey(key, 'a')).toHaveLength(32)
  })

  test('gives the same key for the same input', () => {
    expect(deriveKey(key, 'a').equals(deriveKey(key, 'a'))).toBe(true)
  })

  test('gives a different key per purpose', () => {
    expect(deriveKey(key, 'a').equals(deriveKey(key, 'b'))).toBe(false)
  })

  test('gives a different key per input key', () => {
    expect(
      deriveKey(key, 'a').equals(deriveKey(Buffer.alloc(32, 1), 'a')),
    ).toBe(false)
  })

  test('is never the input key itself', () => {
    expect(deriveKey(key, 'a').equals(key)).toBe(false)
  })

  test('rejects an empty purpose', () => {
    expect(() => deriveKey(key, '')).toThrow('purpose')
  })

  test('rejects a key that is not 32 bytes', () => {
    expect(() => deriveKey(Buffer.alloc(16), 'a')).toThrow('32 bytes')
  })
})

describe('rowHashKeyFromEnv', () => {
  test('derives from DATA_KEY_V1 with the registration.row_hash purpose', () => {
    expect(
      rowHashKeyFromEnv({ DATA_KEY_V1: KEY_HEX }).equals(
        deriveKey(key, 'registration.row_hash'),
      ),
    ).toBe(true)
  })

  test('uses ROW_HASH_KEY when it is set to the key derived from DATA_KEY_V1 (the pin before V1 is retired)', () => {
    const pinned = derivedRowHashKey(KEY_HEX).toString('hex').toUpperCase()
    expect(
      rowHashKeyFromEnv({ DATA_KEY_V1: KEY_HEX, ROW_HASH_KEY: pinned }).equals(
        deriveKey(key, 'registration.row_hash'),
      ),
    ).toBe(true)
  })

  test('refuses a ROW_HASH_KEY that differs from the key derived from DATA_KEY_V1, without echoing either', () => {
    const other = 'cd'.repeat(32)
    const refused = () =>
      rowHashKeyFromEnv({ DATA_KEY_V1: KEY_HEX, ROW_HASH_KEY: other })
    expect(refused).toThrow(/ROW_HASH_KEY.*DATA_KEY_V1/)
    expect(refused).not.toThrow(/cdcd|abab/)
    expect(refused).not.toThrow(derivedRowHashKey(KEY_HEX).toString('hex'))
  })

  test('refuses a ROW_HASH_KEY that is not 64 hex characters, without echoing it', () => {
    const bad = 'zz'.repeat(32)
    expect(() =>
      rowHashKeyFromEnv({ DATA_KEY_V1: KEY_HEX, ROW_HASH_KEY: bad }),
    ).toThrow(/ROW_HASH_KEY/)
    expect(() =>
      rowHashKeyFromEnv({ DATA_KEY_V1: KEY_HEX, ROW_HASH_KEY: bad }),
    ).not.toThrow(/zzzz/)
  })

  test('does not change when a new data key is added or made current (hashes survive a rotation)', () => {
    const before = rowHashKeyFromEnv({ DATA_KEY_V1: KEY_HEX })
    const rotated = rowHashKeyFromEnv({
      DATA_KEY_V1: KEY_HEX,
      DATA_KEY_V2: 'cd'.repeat(32),
      DATA_KEY_CURRENT: 'v2',
    })
    expect(rotated.equals(before)).toBe(true)
  })

  test('is not the data key', () => {
    expect(rowHashKeyFromEnv({ DATA_KEY_V1: KEY_HEX }).equals(key)).toBe(false)
  })
})
