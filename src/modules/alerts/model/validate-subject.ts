// Last line of defence for the "no personal data" rule: the types already refuse names and PINs, and this checks at
// run time that the strings that remain are row ids, closed codes, members of closed lists or calendar days, never
// free text. A free string cannot be told from a name by pattern ('ivanov' is valid base 36), so a stay is
// identified by its row id plus its Beds24 booking id (a number). Reasons name the field, never the value.
import { APARTMENT_CODE_PATTERN, isRowId } from '#/shared/ids'
import { isCalendarDay } from '#/shared/sofia-time'
import { DEVICE_ID_PATTERN } from '#/modules/access'
import { PROBLEM_CATEGORIES } from '#/modules/problems'
import {
  BATTERY_DEVICES,
  BOOKING_IGNORED_REASONS,
  KEYPAD_DEVICES,
  NEAR_STAY_CHANGES,
  SYNC_FAILURE_REASONS,
  SYNC_SOURCES,
  isJobName,
} from './alert-subject'
import type { AlertSubject, StayRef, SubjectType } from './alert-subject'

/** An apartment code as the seed has them: `A10`, `A11`. A tight shape, so no name or number string fits. */
export { APARTMENT_CODE_PATTERN }
// A Beds24 room or booking id has at most ten digits (the stored subject id of `unknown_room` and `booking_ignored`
// is the number as text).
const MAX_BEDS24_ID = 9_999_999_999
const BEDS24_ID_TEXT_PATTERN = /^[0-9]{1,10}$/

function isOneOf(list: readonly string[], value: unknown): boolean {
  return typeof value === 'string' && list.includes(value)
}

function isCount(value: unknown): boolean {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function badMember(
  field: string,
  list: readonly string[],
  value: unknown,
): string | null {
  return isOneOf(list, value) ? null : `${field} is not one of the known values`
}

function badFlag(field: string, value: unknown): string | null {
  return typeof value === 'boolean' ? null : `${field} is not true or false`
}

function badApartmentCode(field: string, value: unknown): string | null {
  const fits = typeof value === 'string' && APARTMENT_CODE_PATTERN.test(value)
  return fits ? null : `${field} is not an apartment code`
}

function badDeviceId(value: unknown): string | null {
  const fits = typeof value === 'string' && DEVICE_ID_PATTERN.test(value)
  return fits ? null : 'deviceId is not a SwitchBot device id'
}

function badRowId(field: string, value: unknown): string | null {
  return isRowId(value) ? null : `${field} is not a row id`
}

function badDay(field: string, value: unknown): string | null {
  return typeof value === 'string' && isCalendarDay(value)
    ? null
    : `${field} is not a calendar day`
}

function badInstant(field: string, value: Date | null): string | null {
  const real = value === null || Number.isFinite(value.getTime())
  return real ? null : `${field} is not a real time`
}

function badCount(field: string, value: unknown): string | null {
  return isCount(value) ? null : `${field} is not a whole number of 0 or more`
}

function badBookingId(value: unknown): string | null {
  const fits =
    typeof value === 'number' && Number.isSafeInteger(value) && value > 0
  return fits ? null : 'stay.beds24BookingId is not a positive whole number'
}

function badBeds24Id(field: string, value: unknown): string | null {
  const fits =
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    value <= MAX_BEDS24_ID
  return fits ? null : `${field} is not a Beds24 id`
}

function badStay(stay: StayRef): string | null {
  return (
    badRowId('stay.id', stay.id) ??
    badBookingId(stay.beds24BookingId) ??
    (stay.apartmentCode === null
      ? null
      : badApartmentCode('stay.apartmentCode', stay.apartmentCode)) ??
    badDay('stay.arrivalOn', stay.arrivalOn) ??
    badDay('stay.departureOn', stay.departureOn)
  )
}

function badDeviceAlert(subject: AlertSubject): string | null {
  switch (subject.kind) {
    case 'device_offline':
      return (
        badApartmentCode('apartmentCode', subject.apartmentCode) ??
        badMember('device', KEYPAD_DEVICES, subject.device)
      )
    case 'battery_low':
      return (
        badApartmentCode('apartmentCode', subject.apartmentCode) ??
        badMember('device', BATTERY_DEVICES, subject.device)
      )
    case 'keypad_nearly_full':
      return (
        badDeviceId(subject.deviceId) ??
        badCount('codeCount', subject.codeCount) ??
        badCount('codeLimit', subject.codeLimit)
      )
    case 'device_missing':
      return badDeviceId(subject.deviceId)
    default:
      return null
  }
}

function badStayFlags(subject: AlertSubject): string | null {
  switch (subject.kind) {
    case 'link_not_written':
      return badInstant('checkInAt', subject.checkInAt)
    case 'code_changed':
      return badFlag('withinProtectionWindow', subject.withinProtectionWindow)
    case 'held_code':
    case 'revoke_unverified':
      return badFlag('overlapsAnotherStay', subject.overlapsAnotherStay)
    case 'near_stay_changed':
      return badMember('change', NEAR_STAY_CHANGES, subject.change)
    case 'problem_report':
      return (
        badRowId('reportId', subject.reportId) ??
        badMember('category', PROBLEM_CATEGORIES, subject.category)
      )
    case 'esti_reminder':
      return (
        badCount('guestsNotSubmitted', subject.guestsNotSubmitted) ??
        badFlag('guestsMissing', subject.guestsMissing)
      )
    default:
      return null
  }
}

function badSystemAlert(subject: AlertSubject): string | null {
  switch (subject.kind) {
    case 'switchbot_calls_high':
      return (
        badDay('day', subject.day) ??
        badCount('callsToday', subject.callsToday) ??
        badCount('dailyLimit', subject.dailyLimit)
      )
    case 'sync_failing':
      return (
        badMember('source', SYNC_SOURCES, subject.source) ??
        (subject.reason === undefined
          ? null
          : badMember('reason', SYNC_FAILURE_REASONS, subject.reason))
      )
    case 'job_stale':
      return (
        (isJobName(subject.job) ? null : 'job is not a known job') ??
        badCount('minutesSinceSuccess', subject.minutesSinceSuccess)
      )
    case 'door_codes_paused':
      return (
        badCount('staysArrivingSoon', subject.staysArrivingSoon) ??
        badCount('codesToRemove', subject.codesToRemove) ??
        (subject.firstArrivalOn === null
          ? null
          : badDay('firstArrivalOn', subject.firstArrivalOn))
      )
    case 'unknown_room':
      return badBeds24Id('roomId', subject.roomId)
    case 'booking_ignored':
      return (
        badBeds24Id('bookingId', subject.bookingId) ??
        (subject.roomId === null
          ? null
          : badBeds24Id('roomId', subject.roomId)) ??
        badMember('reason', BOOKING_IGNORED_REASONS, subject.reason)
      )
    default:
      return null
  }
}

/** Why a subject is refused, or null when it is fine. */
export function invalidSubjectReason(subject: AlertSubject): string | null {
  return (
    ('stay' in subject ? badStay(subject.stay) : null) ??
    badStayFlags(subject) ??
    badDeviceAlert(subject) ??
    badSystemAlert(subject)
  )
}

/** Why the admin origin itself is refused (it must be a bare origin: scheme, host, optional port), or null. */
export function invalidAdminOriginReason(adminOrigin: string): string | null {
  const bare =
    URL.canParse(adminOrigin) && new URL(adminOrigin).origin === adminOrigin
  return bare ? null : 'adminOrigin is not a bare origin'
}

const APARTMENT_DEVICES: readonly string[] = [
  ...KEYPAD_DEVICES,
  ...BATTERY_DEVICES,
]

function isApartmentSubjectId(id: string): boolean {
  const parts = id.split(':')
  const [code, device] = parts
  return (
    parts.length === 2 &&
    APARTMENT_CODE_PATTERN.test(code) &&
    isOneOf(APARTMENT_DEVICES, device)
  )
}

/** The fixed integration ids that carry no variable part. */
const FIXED_INTEGRATION_IDS: readonly string[] = [
  'settings:stay_times',
  'switchbot:credentials',
  'data_key:lead_names',
  'automation:door_codes',
]

function isIntegrationSubjectId(id: string): boolean {
  const parts = id.split(':')
  const [vendor, what, ...rest] = parts
  if (FIXED_INTEGRATION_IDS.includes(id)) return true
  if (vendor === 'beds24') {
    const refused = rest.length === 1 && rest[0] === 'unauthorized'
    return (rest.length === 0 || refused) && isOneOf(SYNC_SOURCES, what)
  }
  if (vendor !== 'switchbot') return false
  if (what === 'device') {
    return rest.length === 1 && DEVICE_ID_PATTERN.test(rest[0] ?? '')
  }
  return rest.length === 0 && badDay('day', what) === null
}

/**
 * Whether a stored subject id has the shape `subjectKey` makes for its type. The repo checks this on every read, so a
 * row edited by hand cannot put free text into a screen that lists alerts.
 */
export function isSubjectIdFor(type: SubjectType, id: string): boolean {
  switch (type) {
    case 'stay':
    case 'problem_report':
      return isRowId(id)
    case 'job':
      return isJobName(id)
    case 'room':
    case 'booking':
      return BEDS24_ID_TEXT_PATTERN.test(id)
    case 'apartment':
      return isApartmentSubjectId(id)
    case 'integration':
      return isIntegrationSubjectId(id)
  }
}
