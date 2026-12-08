// Row ids: time-ordered UUIDs (version 7), made by the app before writing so related rows can go into one
// transaction. Not secret: link tokens and media ids use fully random values instead.
import { v7 } from 'uuid'

/** A new UUID v7. Ids made later sort after earlier ones, also within one millisecond (the uuid package counts). */
export function newId(): string {
  return v7()
}

/** A row id as `newId` makes it: lower-case UUID version 7. Used to keep free text out of audit details and alerts. */
export const ROW_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

/** True for a string shaped like a row id from `newId`. Never throws. */
export function isRowId(value: unknown): value is string {
  return typeof value === 'string' && ROW_ID_PATTERN.test(value)
}

/**
 * A stay's short id: its Beds24 booking id in lower-case base 36 (e.g. 84512307 → '1ebe43'). Derived, never
 * stored. Not personal data and never changes, so it can go into door-code names, alerts and audit details.
 */
export const SHORT_ID_PATTERN = /^[0-9a-z]{1,11}$/

/** An apartment's code as the owner names it (A10, A11): the only apartment reference alerts and audit details carry. */
export const APARTMENT_CODE_PATTERN = /^A[0-9]{2}$/

/** The short id of the stay with this Beds24 booking id. Throws for anything but a positive whole number. */
export function stayShortId(beds24BookingId: number): string {
  if (!Number.isSafeInteger(beds24BookingId) || beds24BookingId <= 0) {
    throw new RangeError('A Beds24 booking id is a positive whole number')
  }
  return beds24BookingId.toString(36)
}
