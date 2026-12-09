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
