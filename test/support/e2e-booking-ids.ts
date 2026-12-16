// The e2e files share one database for the whole run, and a Beds24 booking id is unique, so every file that writes
// stays counts up from its own start. Take a start from here and not from a literal in the file: the unit test next to
// this file checks that the ranges do not overlap and that no e2e file keeps a literal of its own.
export const BOOKING_ID_RANGE = 1_000_000

export const BOOKING_ID_START = {
  guestCheckIn: 71_000_000,
  guestCheckInVariants: 73_000_000,
  guestCheckInRules: 74_000_000,
  guestScanner: 72_000_000,
  /** The seeding helpers of the guest page files (test/support/guest-pages-seed.ts). */
  guestPagesSeed: 91_000_000,
  adminPhone: 94_000_000,
  adminOps: 95_000_000,
  adminOpsEsti: 97_000_000,
  adminOpsSettings: 98_000_000,
  adminStays: 96_000_000,
  /** No stays today; the owner's save checks (admin-stale-saves.e2e.test.ts). */
  adminStaleSaves: 99_000_000,
} as const
