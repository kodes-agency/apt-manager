// The fixed code lists of the guides module. schema.ts builds its CHECK constraints from them, and the rules and
// pages read them from here, so a list lives once and the pure door can share it without loading Drizzle.

// In the order the guest reads them (spec 3.5): building, entrance, area, the apartment's own notes, then check-out
// last, as the stay ends (decision 167). A new category goes in a migration that re-creates the CHECK (0015 added
// check_out).
export const GUIDE_CATEGORIES = [
  'building',
  'entrance',
  'area',
  'apartment',
  'check_out',
] as const
export const GUIDE_VISIBILITIES = ['before_check_in', 'after_check_in'] as const
export const GUIDE_STATUSES = ['draft', 'published'] as const
export type GuideStatus = (typeof GUIDE_STATUSES)[number]
export const GUIDE_BLOCK_TYPES = [
  'text',
  'photo',
  'steps',
  'video',
  'checklist',
  'info_card',
  'link_button',
  'arrival',
  'door',
] as const
