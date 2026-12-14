import { randomBytes } from 'node:crypto'
import { describe, expect, test } from 'vitest'
import { z } from 'zod'
import {
  FieldDecryptionError,
  createFieldCipher,
  decryptJson,
  encryptJson,
  keyRingFromEnv,
} from './field-encryption'
import type { FieldLocation, KeyRing } from './field-encryption'

const KEY_HEX = 'ab'.repeat(32)
const ring: KeyRing = {
  current: 'v1',
  keys: { v1: Buffer.from(KEY_HEX, 'hex') },
}
const cipher = createFieldCipher(ring)
const where: FieldLocation = {
  table: 'stay',
  column: 'lead_name_enc',
  rowId: '0190f1a2-0000-7000-8000-000000000001',
}
const STORED = /^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+$/

/** Flips one bit of the byte at `index` in the base64url part `part` of a stored value. */
function flip(stored: string, part: 1 | 2, index: number): string {
  const parts = stored.split('.')
  const bytes = Buffer.from(parts[part] ?? '', 'base64url')
  bytes[index] = (bytes[index] ?? 0) ^ 1
  return parts
    .map((p, i) => (i === part ? bytes.toString('base64url') : p))
    .join('.')
}

describe('createFieldCipher', () => {
  test('round trips a value in the stored form v1.<iv>.<ciphertext+tag>', () => {
    const stored = cipher.encrypt(where, 'Maria Ivanova')
    expect(stored).toMatch(STORED)
    expect(stored).not.toContain('Maria')
    expect(cipher.decrypt(where, stored)).toBe('Maria Ivanova')
  })

  test('uses a fresh 96-bit IV each time', () => {
    const first = cipher.encrypt(where, 'same')
    const second = cipher.encrypt(where, 'same')
    expect(first).not.toBe(second)
    expect(Buffer.from(first.split('.')[1] ?? '', 'base64url')).toHaveLength(12)
    expect(first.split('.')[1]).not.toBe(second.split('.')[1])
  })

  test('round trips the empty string and Cyrillic text', () => {
    expect(cipher.decrypt(where, cipher.encrypt(where, ''))).toBe('')
    const name = 'Мария Иванова-Петрова 👋'
    expect(cipher.decrypt(where, cipher.encrypt(where, name))).toBe(name)
  })

  test('a value copied to another row, column or table does not decrypt', () => {
    const stored = cipher.encrypt(where, '1234')
    for (const other of [
      { ...where, rowId: '0190f1a2-0000-7000-8000-000000000002' },
      { ...where, column: 'pin_enc' },
      { ...where, table: 'access_grant' },
    ]) {
      expect(() => cipher.decrypt(other, stored)).toThrow(FieldDecryptionError)
    }
  })

  test('the additional data cannot be shifted between fields', () => {
    // A naive "table.column.row" join would make these two the same.
    const a = { table: 'a.b', column: 'c', rowId: 'r' }
    const b = { table: 'a', column: 'b.c', rowId: 'r' }
    expect(() => cipher.decrypt(b, cipher.encrypt(a, 'x'))).toThrow(
      FieldDecryptionError,
    )
  })

  test('tampered ciphertext, tag or IV fails', () => {
    const stored = cipher.encrypt(where, 'Maria Ivanova')
    const length = Buffer.from(stored.split('.')[2] ?? '', 'base64url').length
    for (const tampered of [
      flip(stored, 2, 0),
      flip(stored, 2, length - 1),
      flip(stored, 1, 0),
    ]) {
      expect(() => cipher.decrypt(where, tampered)).toThrow(
        FieldDecryptionError,
      )
    }
  })

  test('a truncated or malformed value fails', () => {
    const stored = cipher.encrypt(where, 'Maria Ivanova')
    const [, iv] = stored.split('.')
    for (const bad of [
      '',
      'v1',
      'v1..',
      `v1.${iv}`,
      `v1.${iv}.`,
      `v1.${iv}.AAAA`,
      stored.slice(0, -4),
      `${stored}.extra`,
      'v1.not base64!.abc',
      `v1.${Buffer.alloc(8).toString('base64url')}.${stored.split('.')[2]}`,
      'Maria Ivanova',
    ]) {
      expect(() => cipher.decrypt(where, bad)).toThrow(FieldDecryptionError)
    }
  })

  test('an unknown key id fails clearly', () => {
    const stored = cipher.encrypt(where, 'x').replace(/^v1\./, 'v2.')
    expect(() => cipher.decrypt(where, stored)).toThrow(/unknown key id/)
  })

  test('a value from another key fails', () => {
    const other = createFieldCipher({
      current: 'v1',
      keys: { v1: randomBytes(32) },
    })
    expect(() => cipher.decrypt(where, other.encrypt(where, 'x'))).toThrow(
      FieldDecryptionError,
    )
  })

  test('decrypts with the key named in the value, encrypts with the current one', () => {
    const v1 = randomBytes(32)
    const old = createFieldCipher({ current: 'v1', keys: { v1 } })
    const rotated = createFieldCipher({
      current: 'v2',
      keys: { v1, v2: randomBytes(32) },
    })
    expect(rotated.decrypt(where, old.encrypt(where, 'x'))).toBe('x')
    expect(rotated.encrypt(where, 'x')).toMatch(/^v2\./)
  })

  test('errors never carry the plaintext, the key or the stored value', () => {
    const stored = cipher.encrypt(where, 'Maria Ivanova')
    const error = (() => {
      try {
        cipher.decrypt({ ...where, rowId: 'other' }, stored)
      } catch (caught) {
        return caught
      }
      return undefined
    })()
    expect(error).toBeInstanceOf(FieldDecryptionError)
    const text = `${String(error)} ${JSON.stringify(error)} ${(error as Error).stack ?? ''}`
    for (const secret of [
      'Maria',
      KEY_HEX,
      stored,
      stored.split('.')[2] ?? '',
    ]) {
      expect(text).not.toContain(secret)
    }
    expect((error as Error).cause).toBeUndefined()
  })

  test('refuses a ring whose current key is missing or not 32 bytes', () => {
    expect(() =>
      createFieldCipher({ current: 'v2', keys: { v1: randomBytes(32) } }),
    ).toThrow(/current key/)
    expect(() =>
      createFieldCipher({ current: 'v1', keys: { v1: randomBytes(16) } }),
    ).toThrow(/32 bytes/)
    expect(() =>
      createFieldCipher({ current: 'v.1', keys: { 'v.1': randomBytes(32) } }),
    ).toThrow(/key id/)
  })

  test('the cipher keeps working if the caller changes its ring afterwards', () => {
    const key = Buffer.from(randomBytes(32))
    const mutable = { current: 'v1', keys: { v1: key } }
    const own = createFieldCipher(mutable)
    const stored = own.encrypt(where, 'x')
    key.fill(0)
    expect(own.decrypt(where, stored)).toBe('x')
  })

  test('refuses an empty table, column or row id', () => {
    for (const bad of [
      { ...where, table: '' },
      { ...where, column: '' },
      { ...where, rowId: '' },
    ]) {
      expect(() => cipher.encrypt(bad, 'x')).toThrow(/table, column and row id/)
    }
  })
})

const identitySchema = z.object({
  firstName: z.string().min(1),
  birthDate: z.iso.date(),
})

describe('encryptJson / decryptJson', () => {
  const guest = { ...where, table: 'guest', column: 'identity_enc' }

  test('round trips a validated value', () => {
    const identity = { firstName: 'Иван', birthDate: '1990-05-01' }
    const stored = encryptJson(cipher, guest, identitySchema, identity)
    expect(stored).toMatch(STORED)
    expect(decryptJson(cipher, guest, identitySchema, stored)).toEqual(identity)
  })

  test('drops unknown keys before encrypting (the schema decides what is stored)', () => {
    const stored = encryptJson(cipher, guest, identitySchema, {
      firstName: 'Ivan',
      birthDate: '1990-05-01',
      extra: 'not stored',
    } as z.input<typeof identitySchema>)
    expect(cipher.decrypt(guest, stored)).not.toContain('not stored')
  })

  test('rejects invalid data before encrypting, without echoing it', () => {
    const bad = { firstName: '', birthDate: '1990-13-45' }
    expect(() => encryptJson(cipher, guest, identitySchema, bad)).toThrow(
      /firstName.*birthDate/s,
    )
    expect(() => encryptJson(cipher, guest, identitySchema, bad)).not.toThrow(
      /1990-13-45/,
    )
  })

  test('rejects a decrypted value that no longer fits the schema', () => {
    const stored = cipher.encrypt(guest, JSON.stringify({ firstName: 'Ivan' }))
    expect(() => decryptJson(cipher, guest, identitySchema, stored)).toThrow(
      FieldDecryptionError,
    )
    const notJson = cipher.encrypt(guest, 'not json')
    expect(() => decryptJson(cipher, guest, identitySchema, notJson)).toThrow(
      FieldDecryptionError,
    )
  })
})

describe('keyRingFromEnv', () => {
  test('builds a v1 ring from DATA_KEY_V1', () => {
    const fromEnv = keyRingFromEnv({ DATA_KEY_V1: KEY_HEX })
    expect(fromEnv.current).toBe('v1')
    expect(Buffer.from(fromEnv.keys.v1)).toEqual(Buffer.from(KEY_HEX, 'hex'))
    const stored = createFieldCipher(fromEnv).encrypt(where, 'x')
    expect(cipher.decrypt(where, stored)).toBe('x')
  })

  const KEY_V2_HEX = 'cd'.repeat(32)

  test('reads every DATA_KEY_V<n> and encrypts with DATA_KEY_CURRENT', () => {
    const fromEnv = keyRingFromEnv({
      DATA_KEY_V1: KEY_HEX,
      DATA_KEY_V2: KEY_V2_HEX,
      DATA_KEY_CURRENT: 'v2',
    })
    expect(fromEnv.current).toBe('v2')
    expect(Object.keys(fromEnv.keys).sort()).toEqual(['v1', 'v2'])
    expect(createFieldCipher(fromEnv).encrypt(where, 'x')).toMatch(/^v2\./)
  })

  test('the current key defaults to v1, also when more keys are set', () => {
    const fromEnv = keyRingFromEnv({
      DATA_KEY_V1: KEY_HEX,
      DATA_KEY_V2: KEY_V2_HEX,
    })
    expect(fromEnv.current).toBe('v1')
  })

  test('rotation: values written with v1 still decrypt once v2 is current, and new writes use v2', () => {
    const before = createFieldCipher(keyRingFromEnv({ DATA_KEY_V1: KEY_HEX }))
    const stored = before.encrypt(where, 'Maria Ivanova')
    expect(stored).toMatch(/^v1\./)

    const after = createFieldCipher(
      keyRingFromEnv({
        DATA_KEY_V1: KEY_HEX,
        DATA_KEY_V2: KEY_V2_HEX,
        DATA_KEY_CURRENT: 'v2',
      }),
    )
    expect(after.decrypt(where, stored)).toBe('Maria Ivanova')
    const written = after.encrypt(where, 'Maria Ivanova')
    expect(written).toMatch(/^v2\./)
    expect(after.decrypt(where, written)).toBe('Maria Ivanova')
    // The old deployment (v1 only) cannot read the new value: rolling back after the first v2 write needs v2 kept.
    expect(() => before.decrypt(where, written)).toThrow(/unknown key id/)
  })

  test('refuses a current key that is not set, naming the variable only', () => {
    expect(() =>
      keyRingFromEnv({ DATA_KEY_V1: KEY_HEX, DATA_KEY_CURRENT: 'v2' }),
    ).toThrow(/DATA_KEY_CURRENT.*DATA_KEY_V2/)
    expect(() =>
      keyRingFromEnv({ DATA_KEY_V1: KEY_HEX, DATA_KEY_CURRENT: 'latest' }),
    ).toThrow(/DATA_KEY_CURRENT/)
  })

  test('refuses an extra key that is not 64 hex characters, without echoing it', () => {
    const bad = 'zz'.repeat(32)
    expect(() =>
      keyRingFromEnv({ DATA_KEY_V1: KEY_HEX, DATA_KEY_V2: bad }),
    ).toThrow(/DATA_KEY_V2/)
    expect(() =>
      keyRingFromEnv({ DATA_KEY_V1: KEY_HEX, DATA_KEY_V2: bad }),
    ).not.toThrow(/zzzz/)
  })

  test('ignores variables that only look similar', () => {
    const fromEnv = keyRingFromEnv({
      DATA_KEY_V1: KEY_HEX,
      DATA_KEY_V0: 'nope',
      DATA_KEY_VX: 'nope',
      DATA_KEY_V2_OLD: 'nope',
    })
    expect(Object.keys(fromEnv.keys)).toEqual(['v1'])
  })

  test('refuses a key that is not 64 hex characters, without echoing it', () => {
    for (const bad of ['ab'.repeat(16), 'zz'.repeat(32), '']) {
      expect(() => keyRingFromEnv({ DATA_KEY_V1: bad })).toThrow(/DATA_KEY_V1/)
    }
    expect(() => keyRingFromEnv({ DATA_KEY_V1: 'zz'.repeat(32) })).not.toThrow(
      /zzzz/,
    )
  })
})
