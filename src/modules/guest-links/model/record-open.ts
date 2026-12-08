// Bookkeeping when a guest opens the link: the first open is kept, the last one moves.
import type { GuestLinkRecord } from './types'

export interface OpenedTimes {
  readonly firstOpenedAt: Date
  readonly lastOpenedAt: Date
}

/** Call only after a successful resolve. Returns the new values; the stored row is not touched. */
export function recordOpen(link: GuestLinkRecord, now: Date): OpenedTimes {
  return { firstOpenedAt: link.firstOpenedAt ?? now, lastOpenedAt: now }
}
