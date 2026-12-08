// Whether two versions of a stay hold the same facts. Beds24's modifiedTime has one-second resolution, so two
// messages can share it with different content; the repo uses this to tell a true re-delivery (a no-op) from a
// second change inside the same second (applied).
import type { StayFacts } from './stay-facts'

type ContentKey = Exclude<keyof StayFacts, 'id' | 'lastSyncedAt'>

/** Every StayFacts field but the row id and the sync time (the unit test checks none is missing). */
export const STAY_CONTENT_KEYS = [
  'beds24BookingId',
  'beds24MasterId',
  'beds24RoomId',
  'apartmentId',
  'status',
  'beds24Status',
  'beds24SubStatus',
  'channel',
  'otaReference',
  'arrivalOn',
  'departureOn',
  'checkInAt',
  'checkOutAt',
  'timesOverridden',
  'numAdult',
  'numChild',
  'leadName',
  'noShowAt',
  'noShowBy',
  'cancelledAt',
  'beds24ModifiedAt',
  'beds24LinkItemId',
] as const satisfies ReadonlyArray<ContentKey>

function sameValue(a: unknown, b: unknown): boolean {
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime()
  return a === b
}

export function sameStayContent(a: StayFacts, b: StayFacts): boolean {
  return STAY_CONTENT_KEYS.every((key) => sameValue(a[key], b[key]))
}
