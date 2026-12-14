// One secret (DATA_KEY_V1), several jobs: each job gets its own key derived from it with HKDF-SHA256, so a key
// used for hashing is never the key that encrypts the stored IDs, and no new environment variable is needed.
// The hash key is always derived from DATA_KEY_V1, never from the current data key: a hash cannot be re-made without
// the guest's ID data, so it must not change when the data keys rotate (a changed hash would make a false "UPD").
// ROW_HASH_KEY pins it to a stored value instead, which is what lets DATA_KEY_V1 be retired one day. The pin must be
// today's derived value (scripts/print-row-hash-key.ts prints it): any other value would change every recomputed
// hash and send false corrections to ЕСТИ, so while DATA_KEY_V1 is set a pin that differs stops the start.
import { hkdfSync, timingSafeEqual } from 'node:crypto'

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

const HEX_KEY = /^[0-9a-fA-F]{64}$/

/** The variables the row-hash key reads: DATA_KEY_V1, and ROW_HASH_KEY when the key is pinned. */
export interface RowHashKeyEnv {
  readonly DATA_KEY_V1: string
  readonly ROW_HASH_KEY?: string | undefined
  readonly [name: string]: string | undefined
}

/** The row-hash key derived from DATA_KEY_V1 (64 hex characters): the value ROW_HASH_KEY must be pinned to. */
export function derivedRowHashKey(dataKeyV1Hex: string): Buffer {
  if (!HEX_KEY.test(dataKeyV1Hex)) {
    throw new Error('DATA_KEY_V1: invalid (must be 64 hex characters)')
  }
  return deriveKey(Buffer.from(dataKeyV1Hex, 'hex'), ROW_HASH_PURPOSE)
}

/**
 * The key for the ЕСТИ row hash: ROW_HASH_KEY (64 hex characters) when it is set, otherwise derived from
 * DATA_KEY_V1. Never from DATA_KEY_CURRENT or a later key, so adding or switching to a new data key changes no hash.
 * A ROW_HASH_KEY that differs from the key derived from DATA_KEY_V1 is refused (the errors name variables only).
 */
export function rowHashKeyFromEnv(env: RowHashKeyEnv): Buffer {
  const derived = derivedRowHashKey(env.DATA_KEY_V1)
  if (env.ROW_HASH_KEY === undefined) return derived
  if (!HEX_KEY.test(env.ROW_HASH_KEY)) {
    throw new Error('ROW_HASH_KEY: invalid (must be 64 hex characters)')
  }
  const pinned = Buffer.from(env.ROW_HASH_KEY, 'hex')
  if (!timingSafeEqual(pinned, derived)) {
    throw new Error(
      'ROW_HASH_KEY: differs from the key derived from DATA_KEY_V1 (set it to the value scripts/print-row-hash-key.ts prints, or remove it)',
    )
  }
  return pinned
}
