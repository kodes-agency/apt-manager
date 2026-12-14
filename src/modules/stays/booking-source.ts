// The booking-source port (docs/architecture.md section 5): Beds24 now. The adapter in integrations/beds24 maps
// Beds24 JSON to a BookingSnapshot and checks it with bookingSnapshotSchema; the stays rules see only snapshots.
import { z } from 'zod'
import type { Result } from '#/shared/result'
import { isCalendarDay } from '#/shared/sofia-time'
import { BEDS24_STATUSES, STAY_CHANNELS } from './model/code-lists'

export type Beds24Status = (typeof BEDS24_STATUSES)[number]
export type BookingChannel = (typeof STAY_CHANNELS)[number]

/** One Beds24 booking as the app needs it. No price: the ЕСТИ night price comes from settings (assumption). */
export interface BookingSnapshot {
  readonly bookingId: number
  readonly masterId: number | null
  // Not in architecture.md's sketch, but needed to ignore other properties (section 7.1, "Other room or property").
  readonly propertyId: number
  readonly roomId: number
  readonly status: Beds24Status
  readonly subStatus: string | null // e.g. 'noShow'
  readonly arrival: string // YYYY-MM-DD
  readonly departure: string // YYYY-MM-DD
  readonly numAdult: number
  readonly numChild: number
  readonly leadName: string | null // personal: stored encrypted, never logged
  readonly channel: BookingChannel // from apiSourceId
  readonly otaReference: string | null // apiReference
  /** The source cannot safely send this booking a chat invitation. */
  readonly linkChatBlocked?: true
  readonly modifiedAt: Date // Beds24 modifiedTime
  /**
   * The GUESTLINK info item. `null`: the message carried the booking's info items and there is no GUESTLINK one
   * (the stored id is cleared). `undefined`: this message did not carry info items, so nothing is known (the
   * stored id is kept). The adapter must set it on purpose either way.
   */
  readonly guestLinkItem: GuestLinkItem | null | undefined
}

export interface GuestLinkItem {
  readonly id: number
  readonly text: string
}

export interface SourceError {
  // `rejected`: Beds24 answered but refused the request (e.g. `success: false` on a write).
  readonly kind:
    | 'unauthorized'
    | 'rate_limited'
    | 'network'
    | 'invalid_response'
    | 'rejected'
    | 'unknown'
  readonly detail: string // never personal data
}

export interface WebhookError {
  readonly kind: 'unauthorized' | 'invalid_body'
  readonly detail: string // never personal data
}

/** A booking in a list that did not map to a snapshot. Names only: never personal data. */
export interface InvalidBooking {
  /** The Beds24 booking id when the body had a numeric one. */
  readonly bookingId: number | null
  /** Our field names (with the validation code) that failed, for the log. */
  readonly fields: ReadonlyArray<string>
}

/**
 * What a list read returns: the bookings that mapped, and those that did not. One odd booking must not hide all the
 * others, but it must not be skipped silently either: the caller applies the valid ones, keeps its
 * cursor where it is while anything is invalid, and reports the ids.
 */
export interface BookingList {
  readonly snapshots: ReadonlyArray<BookingSnapshot>
  readonly invalid: ReadonlyArray<InvalidBooking>
}

/** The stay whose initial link may also go into its platform chat. Recheck these against the live booking. */
export type LinkChatTarget = Pick<
  BookingSnapshot,
  'propertyId' | 'roomId' | 'arrival' | 'departure' | 'channel'
>

export interface BookingSource {
  listChanged: (q: {
    readonly modifiedSince: Date
    readonly departureFrom: string
  }) => Promise<Result<BookingList, SourceError>>
  /** Also used by "resend link" to read the GUESTLINK info item back. */
  getBooking: (
    bookingId: number,
  ) => Promise<Result<BookingSnapshot | null, SourceError>>
  /** Checks the secret header before reading the body. */
  parseWebhook: (
    request: Request,
  ) => Promise<Result<BookingSnapshot, WebhookError>>
  /** Adds the GUESTLINK info item, or updates it by id so there is never a second one. */
  writeGuestLink: (b: {
    readonly bookingId: number
    readonly infoItemId: number | null
    readonly url: string
    /** Omitted by owner operations and by deployments using a Beds24 template for delivery. */
    readonly chat?: LinkChatTarget
  }) => Promise<Result<{ readonly infoItemId: number }, SourceError>>
}

const beds24Id = z.number().int().positive()
const day = z
  .string()
  .refine(isCalendarDay, 'Not a calendar day (expected YYYY-MM-DD)')
const count = z.number().int().nonnegative()

export const bookingSnapshotSchema = z
  .object({
    bookingId: beds24Id,
    masterId: beds24Id.nullable(),
    propertyId: beds24Id,
    roomId: beds24Id,
    status: z.enum(BEDS24_STATUSES),
    subStatus: z.string().nullable(),
    arrival: day,
    departure: day,
    numAdult: count,
    numChild: count,
    leadName: z.string().nullable(),
    channel: z.enum(STAY_CHANNELS),
    otaReference: z.string().nullable(),
    linkChatBlocked: z.literal(true).optional(),
    // z.date() also rejects an invalid Date.
    modifiedAt: z.date(),
    guestLinkItem: z.union([
      z.object({ id: beds24Id, text: z.string() }),
      z.null(),
      z.undefined(),
    ]),
  })
  // Same-format days compare correctly as strings; a stay is at least one night.
  .refine((s) => s.departure > s.arrival, {
    message: 'Departure must be after arrival',
    path: ['departure'],
  }) satisfies z.ZodType<BookingSnapshot>
