// The fixed code lists of the guest-links module. schema.ts builds its CHECK constraints from them, and the rules and
// pages read them from here, so a list lives once and the pure door can share it without loading Drizzle.

export const GUEST_LINK_REVOKE_REASONS = ['rotated', 'cancelled'] as const
// What `last_write_error` may hold (D12): a fixed kind, never vendor text, which could echo the guest URL and token.
export const LINK_WRITE_ERROR_KINDS = [
  'network',
  'unauthorized',
  'rejected',
  'rate_limited',
  'unknown',
] as const
