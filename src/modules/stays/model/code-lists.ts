// The fixed code lists of the stays module. schema.ts builds its CHECK constraints from them, and the rules and
// pages read them from here, so a list lives once and the pure door can share it without loading Drizzle.

export const STAY_STATUSES = ['pending', 'confirmed', 'cancelled'] as const
export const STAY_CHANNELS = [
  'airbnb',
  'booking',
  'vrbo',
  'direct',
  'other',
] as const
/** The booking channel of a stay (Beds24's `apiSourceId`, mapped). */
export type StayChannel = (typeof STAY_CHANNELS)[number]
// Who set no_show_at: Beds24's noShow sub-status, or the owner by hand.
export const NO_SHOW_SOURCES = ['beds24', 'owner'] as const
// The booking statuses Beds24 sends.
export const BEDS24_STATUSES = [
  'confirmed',
  'new',
  'request',
  'inquiry',
  'black',
  'cancelled',
] as const
export const BEDS24_EVENT_SOURCES = ['webhook', 'pull'] as const
export const BEDS24_EVENT_OUTCOMES = ['applied', 'stale', 'ignored'] as const
