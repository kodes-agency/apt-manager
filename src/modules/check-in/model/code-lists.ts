// The fixed code lists of the check-in module. schema.ts builds its CHECK constraints from them, and the rules and
// pages read them from here, so a list lives once and the pure door can share it without loading Drizzle.
import { CITIZENSHIP_GROUP_BY_PRECEDENCE } from '#/shared/countries'
import type { CitizenshipGroup } from '#/shared/countries'

export const CHECK_IN_STATUSES = [
  'not_started',
  'completed',
  'released',
] as const
export const CHECK_IN_COMPLETED_BY = ['guest', 'owner'] as const
// The languages of the guest pages.
export const CHECK_IN_LOCALES = ['en', 'bg'] as const
// The shared list itself, so the CHECK in schema.ts and the check-in rules cannot drift apart.
export const CITIZENSHIP_GROUPS: readonly CitizenshipGroup[] =
  CITIZENSHIP_GROUP_BY_PRECEDENCE
export const GUEST_ENTRY_METHODS = ['typed', 'scanned', 'owner'] as const
export const GUEST_STATUSES = ['draft', 'confirmed'] as const

// The codes of a field problem. An error blocks saving the guest; a warning only asks the guest to check. The
// owner's stay page puts each error code in words keyed by this list, so a new code fails to compile there until it
// has its words, instead of reaching the owner as a bare code.
export const FIELD_ERROR_CODES = [
  'invalid',
  'required',
  'not_allowed',
  'date_invalid',
  'name_too_long',
  'name_not_cyrillic',
  'name_not_latin',
  'sex_invalid',
  'country_invalid',
  'egn_invalid',
  'document_type_invalid',
  'document_number_invalid',
  'document_number_too_long',
  'birth_date_in_future',
  'issued_on_in_future',
  'issued_before_birth',
  'arrival_before_stay',
  'arrival_after_stay',
  'departure_before_stay',
  'departure_after_stay',
  'departure_not_after_arrival',
  'entry_method_invalid',
] as const
export const FIELD_WARNING_CODES = [
  'recommended_missing',
  'name_has_diacritics',
  'egn_checksum_mismatch',
  'egn_birth_date_unreadable',
  'egn_birth_date_mismatch',
  'egn_sex_mismatch',
  'birth_date_implausible',
] as const
