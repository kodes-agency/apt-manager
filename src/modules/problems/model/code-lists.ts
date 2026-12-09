// The fixed code lists of the problems module. schema.ts builds its CHECK constraints from them, and the rules and
// pages read them from here, so a list lives once and the pure door can share it without loading Drizzle.

// The categories a guest can pick; a fixed list keeps free text out (product spec 3.7, an assumption).
export const PROBLEM_CATEGORIES = [
  'door_access',
  'heating_cooling',
  'water',
  'electricity',
  'wifi',
  'appliance',
  'cleanliness',
  'other',
] as const
export const PROBLEM_REPORT_STATUSES = ['open', 'resolved'] as const

export type ProblemCategory = (typeof PROBLEM_CATEGORIES)[number]
export type ProblemStatus = (typeof PROBLEM_REPORT_STATUSES)[number]
