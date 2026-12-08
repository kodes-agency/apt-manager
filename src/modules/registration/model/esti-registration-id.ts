// The id the ЕСТИ portal shows for an entry, as the owner pastes it (architecture 7.4 step 6). Its format is not
// documented, so the check is loose but safe: letters (any alphabet), digits and . _ / - only, at most 64, starting with a letter or
// digit (full-width = + - @ are not letters), so it can never start like a spreadsheet formula if it ever goes in a CSV cell. An empty value clears it.
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'

const ESTI_REGISTRATION_ID_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N}._/-]{0,63}$/u

export function isEstiRegistrationId(value: string): boolean {
  return ESTI_REGISTRATION_ID_PATTERN.test(value)
}

/** Trimmed id, null for empty (clear), or `invalid`. */
export function parseEstiRegistrationId(
  raw: string,
): Result<string | null, 'invalid'> {
  const value = raw.trim()
  if (value === '') return ok(null)
  return isEstiRegistrationId(value) ? ok(value) : err('invalid')
}
