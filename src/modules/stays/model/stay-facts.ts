// The stay as the apply rules see it (one `stay` row, with the lead name already decrypted) and the typed changes
// one Beds24 snapshot makes to it. Flows act on the changes; nothing here does I/O.
import type { Beds24Status, BookingChannel } from '../booking-source'
import type { NO_SHOW_SOURCES } from './code-lists'
import type { StayStatus } from './beds24-mapping'

/** Who set `no_show_at`: Beds24's noShow sub-status, or the owner's "did not arrive". */
export type NoShowSource = (typeof NO_SHOW_SOURCES)[number]

export interface StayFacts {
  readonly id: string
  readonly beds24BookingId: number
  readonly beds24MasterId: number | null
  readonly beds24RoomId: number // raw room, kept for audit
  readonly apartmentId: string | null // null: waiting for an apartment
  readonly status: StayStatus
  readonly beds24Status: Beds24Status
  readonly beds24SubStatus: string | null
  readonly channel: BookingChannel
  readonly otaReference: string | null
  readonly arrivalOn: string
  readonly departureOn: string
  readonly checkInAt: Date | null
  readonly checkOutAt: Date | null
  readonly timesOverridden: boolean
  readonly numAdult: number
  readonly numChild: number
  readonly leadName: string | null // personal: the repo encrypts it into lead_name_enc
  readonly noShowAt: Date | null
  readonly noShowBy: NoShowSource | null // null exactly when noShowAt is null
  readonly cancelledAt: Date | null
  readonly beds24ModifiedAt: Date
  readonly beds24LinkItemId: number | null
  readonly lastSyncedAt: Date
}

/** Fields holding personal data: stored encrypted, kept out of logs, audit details and change payloads. */
export const PERSONAL_STAY_FIELDS = [
  'leadName',
] as const satisfies ReadonlyArray<keyof StayFacts>

export interface GuestCounts {
  readonly numAdult: number
  readonly numChild: number
}

/** What changed, as data. Changes carry ids, days and counts only, never personal values. */
export type StayChange =
  | { readonly type: 'created' }
  | { readonly type: 'confirmed' } // pending → confirmed: a link is due
  | { readonly type: 'unconfirmed' } // confirmed → pending
  | {
      readonly type: 'cancelled'
      readonly from: Exclude<StayStatus, 'cancelled'>
    }
  | {
      readonly type: 'reinstated'
      readonly to: Exclude<StayStatus, 'cancelled'>
    }
  | {
      readonly type: 'dates_changed'
      readonly from: StayDatesPair
      readonly to: StayDatesPair
      readonly timesOverrideDropped: boolean
    }
  | {
      readonly type: 'room_moved'
      readonly from: string | null // apartment id; null = unassigned
      readonly to: string | null
    }
  | {
      readonly type: 'guests_count_changed'
      readonly from: GuestCounts
      readonly to: GuestCounts
    }
  | { readonly type: 'no_show_marked' }
  | { readonly type: 'no_show_cleared' }
  | { readonly type: 'lead_name_changed' } // the value is personal, so not here

export interface StayDatesPair {
  readonly arrivalOn: string
  readonly departureOn: string
}

export type StayChangeType = StayChange['type']

/** A stay with no apartment yet (virtual room): no code, no apartment notes, no ЕСТИ export (decision 82). */
export function isWaitingForApartment(
  stay: Pick<StayFacts, 'apartmentId'>,
): boolean {
  return stay.apartmentId === null
}
