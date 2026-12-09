// What an alert is about. Every field is non-personal by type: ids, codes, dates, counts and fixed lists. There is
// no field for a name, an ID value, a PIN or free text, so such data cannot reach an alert's title or body.
import type { ProblemCategory } from '#/modules/problems'
import type { ALERT_SUBJECT_TYPES } from './code-lists'
import type { AlertKind } from './alert-kinds'

/** What an alert row points at: the table or fixed name the subject id belongs to. */
export type SubjectType = (typeof ALERT_SUBJECT_TYPES)[number]

// The closed lists behind the enum-like fields. The types come from them, and validate-subject.ts checks the values
// against them at run time too.
export const NEAR_STAY_CHANGES = [
  'cancelled',
  'dates_changed',
  'room_moved',
] as const
/**
 * What keeps failing: a Beds24 channel (webhook, pull, token), the SwitchBot credentials, or the stored data key
 * (guest names that cannot be decrypted). One alert kind for all of them, because a new kind needs a migration.
 */
export const SYNC_SOURCES = [
  'webhook',
  'pull',
  'token',
  'switchbot',
  'data_key',
] as const
/**
 * Why it fails: the vendor's error kind (never its detail text), or why a Beds24 pull could not finish. `unauthorized`
 * is a refused credential: it gets "renew the token" words and its own alert.
 */
export const SYNC_FAILURE_REASONS = [
  'unauthorized',
  'rate_limited',
  'network',
  'invalid_response',
  'rejected',
  'unknown',
  'apply_conflict',
  'unreadable_booking',
] as const
export const KEYPAD_DEVICES = ['hub', 'keypad'] as const
export const BATTERY_DEVICES = ['lock', 'keypad'] as const
/** Why a Beds24 booking was not applied as a stay. */
export const BOOKING_IGNORED_REASONS = [
  'unknown_room',
  'other_property',
  'owner_block',
  // A change dated more than 5 minutes ahead: not applied, so the owner must hear of it.
  'future_time',
] as const
export type NearStayChange = (typeof NEAR_STAY_CHANGES)[number]
export type SyncSource = (typeof SYNC_SOURCES)[number]
export type SyncFailureReason = (typeof SYNC_FAILURE_REASONS)[number]
export type KeypadDevice = (typeof KEYPAD_DEVICES)[number]
export type BatteryDevice = (typeof BATTERY_DEVICES)[number]
export type BookingIgnoredReason = (typeof BOOKING_IGNORED_REASONS)[number]

/** The scheduled jobs (architecture section 7), by the name the job runner knows them. Fixed code names, never input. */
export const JOB_NAMES = [
  'every-5-minutes',
  'reconcile-access',
  'write-back-links',
  'run-alert-checks',
  'pull-bookings',
  'purge-expired',
  'daily-checks',
] as const
export type JobName = (typeof JOB_NAMES)[number]

export function isJobName(value: string): value is JobName {
  return (JOB_NAMES as readonly string[]).includes(value)
}

export interface StayRef {
  /** Internal row id (UUID v7): the alert's subject id, dedupe key and admin link. Never shown. */
  readonly id: string
  /**
   * The Beds24 booking id, a positive whole number. Alerts derive the stay's short id from it with `stayShortId`
   * for their texts. A number cannot carry a name, which a short-id string could (`'ivanov'` is valid base 36).
   */
  readonly beds24BookingId: number
  /** One of the apartment codes (`A10`, `A11`). Null while the stay has no apartment (the Booking.com virtual room). */
  readonly apartmentCode: string | null
  readonly arrivalOn: string
  readonly departureOn: string
}

interface StayOnly<TKind extends AlertKind> {
  readonly kind: TKind
  readonly stay: StayRef
}

export type AlertSubject =
  | (StayOnly<'link_not_written'> & {
      /** The stay's effective check-in time; null when not set. Alerts decides how urgent the failure is. */
      readonly checkInAt: Date | null
    })
  | StayOnly<'link_not_opened'>
  | StayOnly<'checkin_missing'>
  | StayOnly<'checkin_missing_arrival_day'>
  | StayOnly<'code_unconfirmed'>
  | StayOnly<'code_failed'>
  | StayOnly<'code_not_working'>
  | (StayOnly<'code_changed'> & { readonly withinProtectionWindow: boolean })
  | (StayOnly<'held_code'> & { readonly overlapsAnotherStay: boolean })
  | (StayOnly<'revoke_unverified'> & { readonly overlapsAnotherStay: boolean })
  | (StayOnly<'near_stay_changed'> & { readonly change: NearStayChange })
  | StayOnly<'stay_unassigned'>
  | (StayOnly<'problem_report'> & {
      readonly reportId: string
      readonly category: ProblemCategory
    })
  | {
      readonly kind: 'device_offline'
      readonly apartmentCode: string
      readonly device: KeypadDevice
    }
  | {
      readonly kind: 'battery_low'
      readonly apartmentCode: string
      readonly device: BatteryDevice
    }
  | {
      readonly kind: 'keypad_nearly_full'
      /** The SwitchBot device id (not secret, not personal). A hub is not tied to one apartment. */
      readonly deviceId: string
      readonly codeCount: number
      readonly codeLimit: number
    }
  | {
      readonly kind: 'switchbot_calls_high'
      readonly day: string
      readonly callsToday: number
      readonly dailyLimit: number
    }
  | {
      readonly kind: 'sync_failing'
      readonly source: SyncSource
      /** Absent when the cause is not known (or, for `data_key`, needs no word). */
      readonly reason?: SyncFailureReason
    }
  | {
      readonly kind: 'job_stale'
      readonly job: JobName
      readonly minutesSinceSuccess: number
    }
  | (StayOnly<'esti_reminder'> & {
      readonly guestsNotSubmitted: number
      readonly guestsMissing: boolean
    })
  | StayOnly<'lockbox_code_change'>
  | { readonly kind: 'unknown_room'; readonly roomId: number }
  /** `stay.check_in_time` or `stay.check_out_time` is not set: no code can be planned. */
  | { readonly kind: 'times_not_set' }
  /** A per-stay override ends before it starts. */
  | StayOnly<'window_invalid'>
  /** No new PIN could be made for a planned code (the PIN length setting, or a full keypad). */
  | StayOnly<'pin_unavailable'>
  /** A keypad that has codes was missing from the device list. */
  | { readonly kind: 'device_missing'; readonly deviceId: string }
  /** The door code could not be sent in the booking chat: the owner sends it by hand. */
  | StayOnly<'code_chat_failed'>
  /** A confirmed stay arrives soon and has no written guest link (cut-over date, `GUEST_ORIGIN` or the write-back). */
  | StayOnly<'link_missing'>
  /** The stay's apartment has no active access point of any kind, so the guest would see no way in. */
  | StayOnly<'no_access_point'>
  /**
   * Door codes are paused (decisions 132, 152) while a booked stay arrives within about a day or a door code waits to
   * be removed. Counts and the first arrival day only, as found when the alert was raised.
   */
  | {
      readonly kind: 'door_codes_paused'
      /** Booked stays whose check-in is within the reminder window and not yet a day past. */
      readonly staysArrivingSoon: number
      /** Door codes that have not ended and should be removed (a revoke not done, or a stay no longer booked). */
      readonly codesToRemove: number
      /** The arrival day of the first of those stays (`YYYY-MM-DD`), or null when none arrives soon. */
      readonly firstArrivalOn: string | null
    }
  /** A Beds24 booking that was not applied (ids only; the room is null when the reason is not about the room). */
  | {
      readonly kind: 'booking_ignored'
      readonly bookingId: number
      readonly roomId: number | null
      readonly reason: BookingIgnoredReason
    }
