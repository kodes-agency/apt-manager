// Plain input and output shapes of the registration rules; the export flow maps database rows onto these.
// Status lists come from this module's schema; the identity and the stay status from their owners' indexes.
import type { GuestStatus, Identity } from '#/modules/check-in'
import type { StayStatus } from '#/modules/stays'
import type {
  REGISTRATION_ACTIONS,
  REGISTRATION_STATUSES,
  REGISTRATION_VOID_REASONS,
} from './code-lists'

export type RegistrationAction = (typeof REGISTRATION_ACTIONS)[number]
export type RegistrationStatus = (typeof REGISTRATION_STATUSES)[number]
export type RegistrationVoidReason = (typeof REGISTRATION_VOID_REASONS)[number]

export interface PlanGuest {
  readonly id: string
  /** Only confirmed guests make rows; a guest back in draft is held as it is (no DEL). */
  readonly status: GuestStatus
  /**
   * Own dates of a guest added later (decision 81); null = the stay's dates. Clamped to the stay's dates; a guest
   * whose own dates no longer overlap the stay is held with an `invalid_dates`/`guestDates` blocker. The
   * minor flag is not an input: it is worked out from the birth date on the guest's arrival day.
   */
  readonly arrivalOn: string | null
  readonly departureOn: string | null
  /** The decrypted `identity_enc`. Null once purged: such a guest is left alone (the purge is not a cancellation). */
  readonly identity: Identity | null
  readonly identityUnreadable?: boolean
}

export interface PlanStay {
  readonly id: string
  /** `confirmed` registers; `pending` (request or inquiry) is held as it is; `cancelled` or a no-show deletes. */
  readonly status: StayStatus
  /** Null while the booking waits in the virtual room: no rows yet, and exported entries are held as they are. */
  readonly apartmentId: string | null
  readonly arrivalOn: string
  readonly departureOn: string
  readonly isNoShow: boolean
  /** "Left early" admin action: the departure date the guest really had. */
  readonly leftEarlyOn: string | null
  /** `stay.esti_price_override`, a decimal string like "95.00". */
  readonly priceOverride: string | null
  /**
   * Effective Sofia wall times 'HH:MM' (the flow fills them with sofiaTimeOf(effectiveStayTimes(...))). Null while
   * the owner has set no check-in/out time: the row is blocked with `times_not_set`.
   */
  readonly checkInTime: string | null
  readonly checkOutTime: string | null
  /**
   * Whether each time is the stay's own (early check-in, late check-out) rather than the settings default. The flow
   * fills them as `times_overridden && check_in_at !== null` (and the same for check-out): effectiveStayTimes falls
   * back to the settings for a side the owner left empty, and that side must stay frozen after export.
   */
  readonly checkInOverridden: boolean
  readonly checkOutOverridden: boolean
}

export interface PlanApartment {
  readonly id: string
  /** A10 or A11: the CSV `Room`. */
  readonly code: string
  readonly floor: number | null
  readonly placeUin: string | null
  /** Default night price, a decimal string like "120.00". */
  readonly defaultNightPrice: string | null
}

/** Which snapshot values were the stay's own (overrides) when the row was made, rather than settings defaults. */
export interface SnapshotOverrides {
  readonly price: boolean
  readonly checkInTime: boolean
  readonly checkOutTime: boolean
}

/**
 * The non-personal copy of what a row reports (the registration snapshot columns). Times are Sofia wall times
 * 'HH:MM'; the flow stores `check_in_at` as sofiaWallTime(arrivalOn, checkInTime) and reads it back with
 * sofiaTimeOf. Once a row is exported, settings defaults (price, times, room code) are taken from here.
 */
export interface RowSnapshot {
  readonly arrivalOn: string
  readonly departureOn: string
  readonly checkInTime: string
  readonly checkOutTime: string
  readonly room: string
  /** Normalised, like "120.00". */
  readonly avgNightPrice: string
  /**
   * Which values were overrides. Null when unknown: the registration table has no column for it yet (migration
   * 0006 question), so stored rows read back null and a frozen value is then taken to be a default. Known flags
   * let a removed override give a correction (the exported override is not kept as if it were the default).
   */
  readonly overrides: SnapshotOverrides | null
}

/** A `registration` row as stored, with the creation time that orders rows of one entry. */
export interface ExistingRegistration {
  readonly id: string
  readonly guestId: string
  readonly apartmentId: string
  readonly placeUin: string
  readonly registerUin: string
  readonly estiRegistrationId: string | null
  readonly action: RegistrationAction
  readonly status: RegistrationStatus
  readonly rowHash: string | null
  /** Null on rows made before the snapshot columns existed, and on void rows. */
  readonly snapshot: RowSnapshot | null
  readonly createdAt: Date
}

/** Everything in a CSV row that describes the person and the stay (not the row's own id or type). */
export interface EstiContent {
  readonly placeUin: string
  readonly registrationDate: string
  readonly identityNumber: string
  readonly firstName: string
  readonly middleName: string
  readonly lastName: string
  readonly birthDate: string
  readonly genderTypeCode: string
  readonly identityDocumentTypeCode: string
  readonly identityDocumentNumber: string
  readonly identityDocumentCountryCode: string
  readonly floor: string
  readonly room: string
  readonly checkInDate: string
  readonly checkOutDate: string
  readonly touristPackage: string
  readonly avgNightPrice: string
}

/** One line of a batch: the content plus the row's own type and the id for the `AccomodationRegisterUin` column. */
export interface EstiRow {
  readonly action: RegistrationAction
  readonly registerUin: string
  readonly content: EstiContent
}
