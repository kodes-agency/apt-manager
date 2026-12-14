// Beds24 API V2 booking JSON → BookingSnapshot (docs/research/beds24-api.md sections 2, 3, 5, 7). Unknown fields are
// allowed (the webhook payload is marked Alpha); the fields the sync needs are checked, then the snapshot is checked
// again with the port's own schema. An issue names the booking id and our field names, never a value.
import { z } from 'zod'
import {
  BEDS24_STATUSES,
  bookingSnapshotSchema,
  channelFromApiSourceId,
} from '#/modules/stays'
import type { BookingSnapshot, GuestLinkItem } from '#/modules/stays'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'

/** The info item code the app writes the guest link under (decision 22). Beds24 codes are matched exactly. */
export const GUEST_LINK_INFO_CODE = 'GUESTLINK'

/** Beds24's "no sub-status" values; both become null. */
const NO_SUB_STATUS: ReadonlySet<string> = new Set(['', 'none'])

export interface BookingIssue {
  /** The Beds24 booking id when the body had a numeric one (not personal data). */
  readonly bookingId: number | null
  /** `<field path> (<zod issue code>)` for each problem. */
  readonly fields: ReadonlyArray<string>
}

export interface SnapshotOptions {
  /** True when the request asked for info items, so a missing list means "none" (guestLinkItem null). */
  readonly infoItemsRequested: boolean
}

const positiveId = z.number().int().positive()
const count = z.number().int().nonnegative()
// Beds24 sends UTC times; a time without a zone is read as UTC (assumption until P0.2 shows the real format).
const beds24Time = z
  .union([
    z.iso.datetime({ offset: true }),
    z.iso.datetime({ local: true }).transform((t) => `${t}Z`),
  ])
  .transform((t) => new Date(t))

const beds24BookingSchema = z.looseObject({
  id: positiveId,
  masterId: z.number().int().nonnegative().nullish(),
  propertyId: positiveId,
  roomId: positiveId,
  status: z.enum(BEDS24_STATUSES),
  subStatus: z.string().nullish(),
  arrival: z.string(),
  departure: z.string(),
  numAdult: count,
  numChild: count.nullish(),
  firstName: z.string().nullish(),
  lastName: z.string().nullish(),
  apiSourceId: z.number().int().nullish(),
  apiReference: z.string().nullish(),
  allowAutoAction: z.unknown().optional(),
  modifiedTime: beds24Time,
  infoItems: z.array(z.unknown()).nullish(),
})

type Beds24Booking = z.infer<typeof beds24BookingSchema>

const guestLinkInfoItemSchema = z.looseObject({
  id: positiveId,
  code: z.literal(GUEST_LINK_INFO_CODE),
  text: z.string().nullish(),
})

/** The newest GUESTLINK item (highest id); items of other codes or odd shapes are ignored. */
export function guestLinkItemOf(
  items: ReadonlyArray<unknown> | null | undefined,
  requested: boolean,
): GuestLinkItem | null | undefined {
  if (items === undefined || items === null) return requested ? null : undefined
  const matches = items.flatMap((item) => {
    const parsed = guestLinkInfoItemSchema.safeParse(item)
    return parsed.success ? [parsed.data] : []
  })
  if (matches.length === 0) return null
  const newest = matches.reduce((a, b) => (b.id > a.id ? b : a))
  return { id: newest.id, text: newest.text ?? '' }
}

const nonEmpty = (value: string | null | undefined): string | null => {
  const trimmed = value?.trim() ?? ''
  return trimmed === '' ? null : trimmed
}

function leadNameOf(booking: Beds24Booking): string | null {
  const parts = [nonEmpty(booking.firstName), nonEmpty(booking.lastName)]
  return nonEmpty(parts.filter((p) => p !== null).join(' '))
}

function subStatusOf(value: string | null | undefined): string | null {
  if (value === null || value === undefined || NO_SUB_STATUS.has(value)) {
    return null
  }
  return value
}

// Calendar imports share a channel name with API bookings but have no chat. Keep syncing even when
// the owner has turned off automation or several competing link items need to be reviewed by hand.
const linkCode = z.looseObject({ code: z.literal(GUEST_LINK_INFO_CODE) })
function linkChatBlocked(booking: Beds24Booking): boolean {
  if (booking.apiSourceId === 10 || booking.apiSourceId === 40) return true
  if (
    booking.allowAutoAction !== undefined &&
    booking.allowAutoAction !== 'enable'
  )
    return true
  const links = (booking.infoItems ?? []).filter(
    (item) => linkCode.safeParse(item).success,
  )
  return (
    links.length > 1 ||
    (links.length === 1 && !guestLinkInfoItemSchema.safeParse(links[0]).success)
  )
}

function toSnapshot(
  booking: Beds24Booking,
  options: SnapshotOptions,
): BookingSnapshot {
  return {
    bookingId: booking.id,
    masterId: booking.masterId ? booking.masterId : null,
    propertyId: booking.propertyId,
    roomId: booking.roomId,
    status: booking.status,
    subStatus: subStatusOf(booking.subStatus),
    arrival: booking.arrival,
    departure: booking.departure,
    numAdult: booking.numAdult,
    numChild: booking.numChild ?? 0,
    leadName: leadNameOf(booking),
    channel: channelFromApiSourceId(booking.apiSourceId ?? null),
    otaReference: nonEmpty(booking.apiReference),
    ...(linkChatBlocked(booking) ? { linkChatBlocked: true as const } : {}),
    modifiedAt: booking.modifiedTime,
    guestLinkItem: guestLinkItemOf(
      booking.infoItems,
      options.infoItemsRequested,
    ),
  }
}

function issueOf(raw: unknown, error: z.ZodError): BookingIssue {
  const id = z.looseObject({ id: positiveId }).safeParse(raw)
  return {
    bookingId: id.success ? id.data.id : null,
    fields: error.issues.map(
      (issue) => `${issue.path.join('.') || '(root)'} (${issue.code})`,
    ),
  }
}

/** One Beds24 booking as a snapshot, or the issue that stops it. */
export function snapshotFromBeds24(
  raw: unknown,
  options: SnapshotOptions,
): Result<BookingSnapshot, BookingIssue> {
  const booking = beds24BookingSchema.safeParse(raw)
  if (!booking.success) return err(issueOf(raw, booking.error))
  const snapshot = bookingSnapshotSchema.safeParse(
    toSnapshot(booking.data, options),
  )
  if (!snapshot.success) return err(issueOf(raw, snapshot.error))
  return ok(snapshot.data)
}
