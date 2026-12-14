// How Beds24 values map onto a stay: channel from apiSourceId, stay status from the Beds24 status, the noShow
// sub-status, and which apartment (or none yet) a Beds24 room means (decisions 16, 64; docs/data-model.md).
import type {
  BookingChannel,
  Beds24Status,
  BookingSnapshot,
  LinkChatTarget,
} from '../booking-source'
import type { STAY_STATUSES } from './code-lists'

export type StayStatus = (typeof STAY_STATUSES)[number]

// Beds24's apiSourceId list (docs/research/beds24-api.md): iCal and XML/API feeds of one platform share a channel.
const CHANNEL_BY_API_SOURCE_ID: ReadonlyMap<number, BookingChannel> = new Map([
  [0, 'direct'],
  [19, 'booking'],
  [46, 'airbnb'],
  [10, 'airbnb'],
  [30, 'vrbo'],
  [40, 'vrbo'],
])

/**
 * Open question, decision 64: Beds24 status `new` counts as booked (confirmed, gets a link) until P0.2 shows what
 * `new` means. Flip to false to treat it as pending instead.
 */
export const NEW_STATUS_COUNTS_AS_BOOKED = true as boolean

export const NO_SHOW_SUB_STATUS = 'noShow'

/** The booking channel; unknown or missing sources are 'other'. */
export function channelFromApiSourceId(
  apiSourceId: number | null,
): BookingChannel {
  if (apiSourceId === null) return 'other'
  return CHANNEL_BY_API_SOURCE_ID.get(apiSourceId) ?? 'other'
}

/** The stay status for a Beds24 status; null for `black` (owner blocks never become stays). */
export function stayStatusOf(status: Beds24Status): StayStatus | null {
  switch (status) {
    case 'confirmed':
      return 'confirmed'
    case 'new':
      return NEW_STATUS_COUNTS_AS_BOOKED ? 'confirmed' : 'pending'
    case 'request':
    case 'inquiry':
      return 'pending'
    case 'cancelled':
      return 'cancelled'
    case 'black':
      return null
  }
}

/** Beds24's sub-status is case-sensitive; only the exact `noShow` counts. */
export function isNoShow(subStatus: string | null): boolean {
  return subStatus === NO_SHOW_SUB_STATUS
}

/** Direct link delivery requires the current booking and one of the connected chat channels. */
export function matchesLinkChat(
  booking: BookingSnapshot | null,
  input: { readonly bookingId: number; readonly chat: LinkChatTarget },
): booking is BookingSnapshot {
  const target = input.chat
  return (
    booking !== null &&
    booking.bookingId === input.bookingId &&
    booking.propertyId === target.propertyId &&
    booking.roomId === target.roomId &&
    booking.arrival === target.arrival &&
    booking.departure === target.departure &&
    booking.channel === target.channel &&
    ['airbnb', 'booking', 'vrbo'].includes(booking.channel) &&
    stayStatusOf(booking.status) === 'confirmed' &&
    !isNoShow(booking.subStatus) &&
    !booking.linkChatBlocked &&
    booking.guestLinkItem !== undefined
  )
}

export interface ApartmentRoom {
  readonly id: string
  readonly code: string
  readonly beds24RoomId: number
}

/** The apartment table plus the `beds24.virtual_room_ids` setting. */
export interface RoomMap {
  readonly apartments: ReadonlyArray<ApartmentRoom>
  readonly virtualRoomIds: ReadonlyArray<number>
}

export type RoomPlacement =
  | {
      readonly kind: 'apartment'
      readonly apartment: { readonly id: string; readonly code: string }
    }
  // A virtual room (Booking.com 761531): the stay waits for an apartment (decisions 16, 69, 82).
  | { readonly kind: 'unassigned' }
  | { readonly kind: 'unknown_room' }

/** Where a Beds24 room puts a stay. A real apartment wins if a room is also listed as virtual by mistake. */
export function placeRoom(roomId: number, rooms: RoomMap): RoomPlacement {
  const apartment = rooms.apartments.find((a) => a.beds24RoomId === roomId)
  if (apartment) {
    return {
      kind: 'apartment',
      apartment: { id: apartment.id, code: apartment.code },
    }
  }
  if (rooms.virtualRoomIds.includes(roomId)) return { kind: 'unassigned' }
  return { kind: 'unknown_room' }
}
