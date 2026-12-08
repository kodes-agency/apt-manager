// One secret (DATA_KEY_V1), several jobs: each job gets its own key derived from it with HKDF-SHA256, so a key
// used for hashing is never the key that encrypts the stored IDs, and no new environment variable is needed.
import { hkdfSync } from 'node:crypto'

const KEY_BYTES = 32
const ROW_HASH_PURPOSE = 'registration.row_hash'

/** A 32-byte key for one purpose. Same key and purpose always give the same result; other purposes differ. */
export function deriveKey(key: Uint8Array, purpose: string): Buffer {
  if (key.length !== KEY_BYTES) {
    throw new Error(`Key derivation: the key must be ${KEY_BYTES} bytes`)
  }
  if (!purpose) throw new Error('Key derivation: a purpose is required')
  // No salt: the input is already a random key, and the purpose in `info` is what separates the outputs.
  return Buffer.from(
    hkdfSync('sha256', key, Buffer.alloc(0), purpose, KEY_BYTES),
  )
}

/** The key for the ЕСТИ row hash, derived from the data key (hex, as in the environment). */
export function rowHashKeyFromEnv(env: {
  readonly DATA_KEY_V1: string
}): Buffer {
  return deriveKey(Buffer.from(env.DATA_KEY_V1, 'hex'), ROW_HASH_PURPOSE)
}
