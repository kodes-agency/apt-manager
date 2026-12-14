// Input shapes for the door-code rules. Status lists come from their owners: the access lists from ../schema.ts,
// the stay and check-in statuses from those modules (architecture section 6). Flows map their rows onto these.
// Times are instants (Date); calendar days are 'YYYY-MM-DD' in Europe/Sofia.
import type { CheckInStatus } from '#/modules/check-in'
import type { StayStatus, StayTimes } from '#/modules/stays'
import { ACCESS_GRANT_LIVE_STATUSES } from './code-lists'
import type {
  ACCESS_GRANT_REVOKE_REASONS,
  ACCESS_GRANT_STATUSES,
  ACCESS_POINT_KINDS,
  ACCESS_POINT_METHODS,
  ACCESS_POINT_ROLES,
  ACCESS_POINT_SHOW_FROM,
} from './code-lists'
import type { DeviceId } from '../provider'

export type { CheckInStatus, DeviceId, StayStatus, StayTimes }

export type AccessPointKind = (typeof ACCESS_POINT_KINDS)[number]
export type AccessPointMethod = (typeof ACCESS_POINT_METHODS)[number]
export type AccessPointRole = (typeof ACCESS_POINT_ROLES)[number]
export type AccessPointShowFrom = (typeof ACCESS_POINT_SHOW_FROM)[number]
export type GrantStatus = (typeof ACCESS_GRANT_STATUSES)[number]
export type GrantRevokeReason = (typeof ACCESS_GRANT_REVOKE_REASONS)[number]

const LIVE_STATUSES: ReadonlySet<GrantStatus> = new Set(
  ACCESS_GRANT_LIVE_STATUSES,
)

/** A status the one-live-grant-per-stay-and-point index counts (when the grant is not held). */
export function isLiveStatus(status: GrantStatus): boolean {
  return LIVE_STATUSES.has(status)
}

/** Owner actions revoke even a protected code (decision 98; "Revoke now"). */
export const OWNER_REVOKE_REASONS: readonly GrantRevokeReason[] = [
  'new_code',
  'owner',
]

/** The settings these rules read, passed in by the caller (data-model "Settings and places"). */
export interface AccessSettings {
  /** `access.lead_hours` (48): a code is created this long before check-in. */
  readonly leadHours: number
  /** `access.alert_hours` (24): an unconfirmed code alerts this long before check-in at the earliest. */
  readonly alertHours: number
  /** `access.late_alert_minutes` (15): and not sooner than this long after the grant was first created. */
  readonly lateAlertMinutes: number
  /** `access.protect_hours` (48): a shown code is protected from check-in minus this until check-out. */
  readonly protectHours: number
  /** `access.delete_attempts` (3): deletes before a grant becomes revoke_unverified. */
  readonly deleteAttempts: number
  /** `access.pin_length` (6): digits in a new PIN; SwitchBot allows 6 to 12. */
  readonly pinLength: number
}

/**
 * What the door-code rules need from a stay (and its check-in row). `checkInAt`/`checkOutAt` are the EFFECTIVE
 * times from `effectiveStayTimes` (stays module): the override when set, else the settings times; null = not set.
 */
export interface AccessStay extends StayTimes {
  readonly id: string
  /** `stayShortId(beds24BookingId)`: used in provider key names and alerts (no personal data). */
  readonly shortId: string
  readonly status: StayStatus
  /** Empty while the booking sits in the virtual room (Booking.com 761531). */
  readonly apartmentId: string | null
  readonly arrivalOn: string
  readonly departureOn: string
  readonly noShowAt: Date | null
  readonly checkInStatus: CheckInStatus
  /** `stay.fallback_shown_at`: the lockbox code was shown to this stay. */
  readonly fallbackShownAt: Date | null
}

export interface AccessPoint {
  readonly id: string
  /** Empty = shared by every apartment (entrance, a shared lockbox). */
  readonly apartmentId: string | null
  readonly kind: AccessPointKind
  readonly method: AccessPointMethod
  readonly providerDeviceId: DeviceId | null
  readonly role: AccessPointRole
  readonly showFrom: AccessPointShowFrom
  readonly active: boolean
  readonly sortOrder: number
}

/** The fields of an `access_grant` row the state machine changes. */
export interface GrantState {
  readonly status: GrantStatus
  readonly revokeHeld: boolean
  readonly attempts: number
  readonly deleteAttempts: number
  readonly lastAttemptAt: Date | null
  readonly lastError: string | null
  readonly confirmedAt: Date | null
  readonly providerKeyId: string | null
  readonly startsAt: Date
  readonly endsAt: Date
  readonly firstShownAt: Date | null
  readonly chatSentAt: Date | null
  readonly revokeReason: GrantRevokeReason | null
  readonly revokedAt: Date | null
}

/** An `access_grant` row as the rules see it; `pin` is decrypted by the caller, `deviceId` joined from the point. */
export interface Grant extends GrantState {
  readonly id: string
  readonly stayId: string
  readonly accessPointId: string
  readonly apartmentId: string
  readonly deviceId: DeviceId
  readonly replacesGrantId: string | null
  readonly providerKeyName: string
  readonly pin: string | null
  readonly createdAt: Date
}

/** From check-in time to check-out time; a code is valid inside [startsAt, endsAt). */
export interface CodeWindow {
  readonly startsAt: Date
  readonly endsAt: Date
}
