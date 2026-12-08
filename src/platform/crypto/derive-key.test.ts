import { describe, expect, test } from 'vitest'
import { deriveKey, rowHashKeyFromEnv } from './derive-key'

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

  test('is not the data key', () => {
    expect(rowHashKeyFromEnv({ DATA_KEY_V1: KEY_HEX }).equals(key)).toBe(false)
  })
})
