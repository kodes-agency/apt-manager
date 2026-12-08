// The `row_hash` of a registration: an HMAC over the values that go into the CSV, so an edit that changes
// nothing makes no UPD. Keyed, because the values are personal data and a plain hash of a birth date is guessable.
// The key comes in as a parameter: the export flow passes rowHashKeyFromEnv(env) from #/platform/crypto/derive-key
// (HKDF of DATA_KEY_V1, purpose registration.row_hash). This module never reads the environment.
import { createHmac } from 'node:crypto'
import type { EstiContent } from './types'

/**
 * Every EstiContent field, in a fixed order, so adding a property to EstiContent later cannot silently reorder the
 * hashed text. The `satisfies` check below keeps it complete.
 */
export const CONTENT_FIELDS = [
  'placeUin',
  'registrationDate',
  'identityNumber',
  'firstName',
  'middleName',
  'lastName',
  'birthDate',
  'genderTypeCode',
  'identityDocumentTypeCode',
  'identityDocumentNumber',
  'identityDocumentCountryCode',
  'floor',
  'room',
  'checkInDate',
  'checkOutDate',
  'touristPackage',
  'avgNightPrice',
] as const satisfies readonly (keyof EstiContent)[]

// Fails to compile if EstiContent gains a field that CONTENT_FIELDS lacks.
type MissingField = Exclude<keyof EstiContent, (typeof CONTENT_FIELDS)[number]>
const NO_MISSING_FIELD: [MissingField] extends [never] ? true : never = true
void NO_MISSING_FIELD

/** A 32-byte key, derived for this purpose only (security L2: never a short or reused secret). */
export type HashKey = Uint8Array
const HASH_KEY_BYTES = 32

/** The row id and type are not hashed: they say which entry and what to do, not what was reported. */
export function hashContent(content: EstiContent, key: HashKey): string {
  if (key.length !== HASH_KEY_BYTES) {
    throw new Error(`The row hash key must be ${HASH_KEY_BYTES} bytes`)
  }
  // JSON keeps the column boundaries, so values cannot slide between neighbours and collide.
  const text = JSON.stringify(CONTENT_FIELDS.map((field) => content[field]))
  return createHmac('sha256', key).update(text).digest('hex')
}

/**
 * Whether a row's stored hash matches the content about to be exported. Every action has a checkable hash: NEW and
 * UPD rows hash their built content, DEL rows hash their DEL content (buildDelContent: the reported snapshot plus
 * today's identity; M1). planRegistrationRows' `exportable` already lists only pending rows whose hash matches
 * today's data, with that content, so the export flow uses this as a last guard: false means re-plan, never export
 * under a stale hash. A purged (null) hash never matches.
 */
export function isRowHashCurrent(
  storedHash: string | null,
  content: EstiContent,
  key: HashKey,
): boolean {
  return storedHash !== null && storedHash === hashContent(content, key)
}
