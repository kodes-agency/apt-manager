// The fixed code lists of the access module. schema.ts builds its CHECK constraints from them, and the rules and
// pages read them from here, so a list lives once and the pure door can share it without loading Drizzle.

export const ACCESS_POINT_KINDS = [
  'apartment_door',
  'building_entrance',
  'lockbox',
  'other',
] as const
export const ACCESS_POINT_METHODS = [
  'provider_code',
  'static_code',
  'instructions',
] as const
export const ACCESS_POINT_PROVIDERS = ['switchbot'] as const
export const ACCESS_POINT_ROLES = ['primary', 'fallback'] as const
export const ACCESS_POINT_SHOW_FROM = [
  'always',
  'after_check_in',
  'arrival_day',
] as const
export const ACCESS_GRANT_STATUSES = [
  'planned',
  'creating',
  'confirmed',
  'expired',
  'failed',
  'revoking',
  'revoked',
  'revoke_unverified',
  'cancelled',
] as const
// The statuses that count as "live" for the one-grant-per-stay-and-point rule.
export const ACCESS_GRANT_LIVE_STATUSES = [
  'planned',
  'creating',
  'confirmed',
] as const
export const ACCESS_GRANT_REVOKE_REASONS = [
  'cancelled',
  'dates_changed',
  'room_changed',
  'no_show',
  'new_code',
  'owner',
] as const
