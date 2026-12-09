// The fixed code lists of the guides module. schema.ts builds its CHECK constraints from them, and the rules and
// pages read them from here, so a list lives once and the pure door can share it without loading Drizzle.
export const GUIDE_CATEGORIES = [
  'building',
  'entrance',
  'area',
  'apartment',
] as const
export const GUIDE_VISIBILITIES = ['before_check_in', 'after_check_in'] as const
export const GUIDE_STATUSES = ['draft', 'published'] as const
export const GUIDE_BLOCK_TYPES = [
  'text',
  'steps',
  'video',
  'checklist',
  'info_card',
  'link_button',
] as const
