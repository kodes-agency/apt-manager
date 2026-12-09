// Field encryption for the *_enc columns (architecture section 9): AES-256-GCM, a random 96-bit IV per value, and
// table + column + row id as additional data, so a value copied to another row or column fails to decrypt.
// Stored as `<key id>.<iv>.<ciphertext+tag>` (base64url); the key id picks the key, so keys can rotate later.
//
// Synchronous node:crypto rather than WebCrypto: the app runs only on Node (Railway), and a sync API keeps row
// mapping in repos free of awaits. Errors never carry the plaintext, the key, the stored value or the row id.
import {
  createCipheriv,
  createDecipheriv,
  createSecretKey,
  randomBytes,
} from 'node:crypto'
import type { KeyObject } from 'node:crypto'
import type { z } from 'zod'

const ALGORITHM = 'aes-256-gcm'
const KEY_BYTES = 32
const IV_BYTES = 12
const TAG_BYTES = 16
const KEY_ID = /^v[1-9]\d*$/
const BASE64URL = /^[A-Za-z0-9_-]+$/
const DATA_KEY_HEX = /^[0-9a-fA-F]{64}$/

/** Keys by id ('v1', later 'v2', ...); new values are encrypted with `current`. */
export interface KeyRing {
  readonly current: string
  readonly keys: Readonly<Record<string, Uint8Array>>
}

/** Where a value lives. All three are bound into the ciphertext. */
export interface FieldLocation {
  readonly table: string
  readonly column: string
  readonly rowId: string
}

export interface FieldCipher {
  readonly encrypt: (where: FieldLocation, plaintext: string) => string
  readonly decrypt: (where: FieldLocation, stored: string) => string
}

export type FieldDecryptionReason =
  'malformed' | 'unknown-key-id' | 'authentication-failed' | 'invalid-content'

const REASON_TEXT: Readonly<Record<FieldDecryptionReason, string>> = {
  malformed: 'not an encrypted value in the expected format',
  'unknown-key-id': 'unknown key id',
  'authentication-failed':
    'wrong key, or the value was changed or moved from another row or column',
  'invalid-content': 'the decrypted value does not match its schema',
}

/** A stored value could not be read. Names the table and column only, never the row id or any content. */
export class FieldDecryptionError extends Error {
  readonly reason: FieldDecryptionReason

  constructor(where: FieldLocation, reason: FieldDecryptionReason) {
    super(
      `Cannot decrypt ${where.table}.${where.column}: ${REASON_TEXT[reason]}`,
    )
    this.name = 'FieldDecryptionError'
    this.reason = reason
  }
}

function toKeyObject(id: string, key: Uint8Array | undefined): KeyObject {
  if (!KEY_ID.test(id)) throw new Error('Key ring: key id must look like v1')
  if (key?.length !== KEY_BYTES) {
    throw new Error(`Key ring: key ${id} must be ${KEY_BYTES} bytes`)
  }
  // createSecretKey copies the bytes, so later changes to the caller's buffer do not reach the cipher.
  return createSecretKey(Buffer.from(key))
}

function assertLocation(where: FieldLocation): void {
  if (!where.table || !where.column || !where.rowId) {
    throw new Error('Field encryption needs a table, column and row id')
  }
}

/** A JSON array cannot be confused across fields the way 'a.b' + 'c' and 'a' + 'b.c' can. */
function additionalData(keyId: string, where: FieldLocation): Buffer {
  return Buffer.from(
    JSON.stringify([keyId, where.table, where.column, where.rowId]),
    'utf8',
  )
}

/** Strict base64url: only the alphabet, no padding, and the canonical encoding of the bytes it decodes to. */
function decodeBase64url(part: string): Buffer | null {
  if (!BASE64URL.test(part)) return null
  const bytes = Buffer.from(part, 'base64url')
  return bytes.toString('base64url') === part ? bytes : null
}

interface StoredParts {
  readonly keyId: string
  readonly iv: Buffer
  readonly ciphertext: Buffer
  readonly tag: Buffer
}

function splitStored(stored: string): StoredParts | null {
  const parts = stored.split('.')
  if (parts.length !== 3) return null
  const [keyId = '', ivPart = '', bodyPart = ''] = parts
  const iv = decodeBase64url(ivPart)
  const body = decodeBase64url(bodyPart)
  if (!KEY_ID.test(keyId) || iv?.length !== IV_BYTES) return null
  if (!body || body.length < TAG_BYTES) return null
  return {
    keyId,
    iv,
    ciphertext: body.subarray(0, body.length - TAG_BYTES),
    tag: body.subarray(body.length - TAG_BYTES),
  }
}

/** A cipher over a key ring. Throws at once if the ring is unusable, so a bad key fails at startup. */
export function createFieldCipher(ring: KeyRing): FieldCipher {
  const keys: ReadonlyMap<string, KeyObject> = new Map(
    Object.entries(ring.keys).map(([id, key]) => [id, toKeyObject(id, key)]),
  )
  const currentId = ring.current
  const currentKey = keys.get(currentId)
  if (!currentKey) throw new Error('Key ring: the current key is missing')

  return Object.freeze({
    encrypt(where: FieldLocation, plaintext: string): string {
      assertLocation(where)
      const iv = randomBytes(IV_BYTES)
      const cipher = createCipheriv(ALGORITHM, currentKey, iv, {
        authTagLength: TAG_BYTES,
      })
      cipher.setAAD(additionalData(currentId, where))
      const body = Buffer.concat([
        cipher.update(plaintext, 'utf8'),
        cipher.final(),
        cipher.getAuthTag(),
      ])
      return `${currentId}.${iv.toString('base64url')}.${body.toString('base64url')}`
    },

    decrypt(where: FieldLocation, stored: string): string {
      assertLocation(where)
      const parts = splitStored(stored)
      if (!parts) throw new FieldDecryptionError(where, 'malformed')
      const key = keys.get(parts.keyId)
      if (!key) throw new FieldDecryptionError(where, 'unknown-key-id')
      try {
        const decipher = createDecipheriv(ALGORITHM, key, parts.iv, {
          authTagLength: TAG_BYTES,
        })
        decipher.setAAD(additionalData(parts.keyId, where))
        decipher.setAuthTag(parts.tag)
        return Buffer.concat([
          decipher.update(parts.ciphertext),
          decipher.final(),
        ]).toString('utf8')
      } catch {
        // The node error says nothing useful beyond "auth failed"; it is dropped so nothing else can leak.
        throw new FieldDecryptionError(where, 'authentication-failed')
      }
    },
  })
}

/** Paths and Zod issue codes only: the values themselves may be ID data. */
function describeIssues(issues: ReadonlyArray<z.core.$ZodIssue>): string {
  return issues
    .map((issue) => `${issue.path.join('.') || '(root)'} (${issue.code})`)
    .join('; ')
}

/**
 * Validates a value with its schema, then encrypts it as JSON. Only what the schema outputs is stored (unknown
 * keys of a plain object schema are dropped). Use schemas whose output parses again, since reading re-validates.
 */
export function encryptJson<T>(
  cipher: FieldCipher,
  where: FieldLocation,
  schema: z.ZodType<T>,
  value: T,
): string {
  const parsed = schema.safeParse(value)
  if (!parsed.success) {
    throw new Error(
      `Invalid value for ${where.table}.${where.column}: ${describeIssues(parsed.error.issues)}`,
    )
  }
  return cipher.encrypt(where, JSON.stringify(parsed.data))
}

/** Decrypts a JSON value and validates it with its schema; any mismatch is a FieldDecryptionError. */
export function decryptJson<T>(
  cipher: FieldCipher,
  where: FieldLocation,
  schema: z.ZodType<T>,
  stored: string,
): T {
  const text = cipher.decrypt(where, stored)
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    throw new FieldDecryptionError(where, 'invalid-content')
  }
  const parsed = schema.safeParse(json)
  if (!parsed.success) throw new FieldDecryptionError(where, 'invalid-content')
  return parsed.data
}

/** The variables the key ring reads: DATA_KEY_V1 (required), more DATA_KEY_V<n> and DATA_KEY_CURRENT (optional). */
export interface KeyEnv {
  readonly DATA_KEY_V1: string
  readonly DATA_KEY_CURRENT?: string | undefined
  readonly [name: string]: string | undefined
}

const DATA_KEY_VARIABLE = /^DATA_KEY_V([1-9]\d*)$/

/**
 * The key ring from the environment: every DATA_KEY_V<n> (64 hex characters each) is a key `v<n>`, and
 * DATA_KEY_CURRENT (default `v1`) names the one that encrypts new values. Stored values name their own key, so a
 * rotation is: add DATA_KEY_V2, deploy, then set DATA_KEY_CURRENT=v2. Keep every key that still has values (or a hash,
 * see rowHashKeyFromEnv). Errors name the variable, never its value.
 */
export function keyRingFromEnv(env: KeyEnv): KeyRing {
  const keys: Record<string, Uint8Array> = {}
  for (const [name, value] of Object.entries(env)) {
    const match = DATA_KEY_VARIABLE.exec(name)
    if (match === null || value === undefined) continue
    if (!DATA_KEY_HEX.test(value)) {
      throw new Error(`${name}: invalid (must be 64 hex characters)`)
    }
    keys[`v${match[1]}`] = Buffer.from(value, 'hex')
  }
  if (!('v1' in keys)) {
    throw new Error('DATA_KEY_V1: invalid (must be 64 hex characters)')
  }
  const current = env.DATA_KEY_CURRENT ?? 'v1'
  if (!KEY_ID.test(current)) {
    throw new Error('DATA_KEY_CURRENT: invalid (must look like v2)')
  }
  if (!(current in keys)) {
    throw new Error(
      `DATA_KEY_CURRENT: names ${current}, but DATA_KEY_${current.toUpperCase()} is not set`,
    )
  }
  return Object.freeze({ current, keys: Object.freeze(keys) })
}
