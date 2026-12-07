// Beds24 booking webhook (API V2 body: { timeStamp, booking: {...}, infoItems, ... }). Beds24 signs nothing, so a
// long random secret in a custom header is the only proof the call is from Beds24 (decision 14).
import { createHash, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'

export const WEBHOOK_SECRET_HEADER = 'x-webhook-secret'

/** Does the header carry the configured secret? Constant time; an empty secret never matches. */
export function isAuthorized(
  provided: string | null,
  expected: string,
): boolean {
  if (!provided || !expected) return false
  const digest = (value: string) => createHash('sha256').update(value).digest()
  return timingSafeEqual(digest(provided), digest(expected))
}

/** The booking fields the sync needs, without personal values; `fieldNames` shows the body's shape. */
export interface WebhookSummary {
  readonly bookingId: number | null
  readonly roomId: number | null
  readonly status: string | null
  readonly subStatus: string | null
  readonly arrival: string | null
  readonly departure: string | null
  readonly modifiedTime: string | null
  readonly channel: string | null
  readonly numAdult: number | null
  readonly numChild: number | null
  readonly fieldNames: ReadonlyArray<string>
}

const integer = z.number().int().nullable().catch(null)
const text = z.string().nullable().catch(null)
const bookingSchema = z.object({
  id: integer.default(null),
  roomId: integer.default(null),
  status: text.default(null),
  subStatus: text.default(null),
  arrival: text.default(null),
  departure: text.default(null),
  modifiedTime: text.default(null),
  channel: text.default(null),
  numAdult: integer.default(null),
  numChild: integer.default(null),
})

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function fieldNamesOf(body: Record<string, unknown>): ReadonlyArray<string> {
  const booking = isRecord(body.booking)
    ? Object.keys(body.booking).map((key) => `booking.${key}`)
    : []
  const topLevel = Object.keys(body).filter(
    (key) => key !== 'booking' || !isRecord(body.booking),
  )
  return Object.freeze([...topLevel, ...booking].sort())
}

/** Summarise a webhook body; fields that are missing or of the wrong type become null instead of failing. */
export function summarizeBookingWebhook(body: unknown): WebhookSummary {
  const record = isRecord(body) ? body : {}
  const booking = bookingSchema.parse(
    isRecord(record.booking) ? record.booking : {},
  )
  return Object.freeze({
    bookingId: booking.id,
    roomId: booking.roomId,
    status: booking.status,
    subStatus: booking.subStatus,
    arrival: booking.arrival,
    departure: booking.departure,
    modifiedTime: booking.modifiedTime,
    channel: booking.channel,
    numAdult: booking.numAdult,
    numChild: booking.numChild,
    fieldNames: fieldNamesOf(record),
  })
}
