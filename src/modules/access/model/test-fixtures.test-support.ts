// Builders for the access-model tests: one valid default per shape, overridden per test, so each test states only
// what it is about. Test support only; nothing in the app imports this file.
import { effectiveStayTimes } from '#/modules/stays'
import type { StayTimeSettings } from '#/modules/stays'
import type { AccessPoint, AccessSettings, AccessStay, Grant } from './types'

export const at = (iso: string): Date => new Date(iso)

/** `stay.check_in_time` / `stay.check_out_time` for the fixtures. */
export const TIMES: StayTimeSettings = {
  checkInTime: '15:00',
  checkOutTime: '11:00',
}

export const SETTINGS: AccessSettings = {
  leadHours: 48,
  alertHours: 24,
  lateAlertMinutes: 15,
  protectHours: 48,
  deleteAttempts: 3,
  pinLength: 6,
}

export const A10 = 'apt-a10'
export const A11 = 'apt-a11'

/** What a test may set on a stay: any field, plus the settings times and the per-stay override the flow merges. */
export type StayOver = Partial<Omit<AccessStay, 'checkInAt' | 'checkOutAt'>> & {
  readonly times?: StayTimeSettings
  /** The stored override (`times_overridden`); effective times are worked out by `effectiveStayTimes`. */
  readonly override?: {
    readonly checkInAt?: Date | null
    readonly checkOutAt?: Date | null
  }
}

/**
 * Arrival 2027-01-10 15:00 Sofia (13:00Z), departure 2027-01-12 11:00 Sofia (09:00Z). The effective times come
 * from the stays module's `effectiveStayTimes`, as the reconcile flow computes them.
 */
export function makeStay(over: StayOver = {}): AccessStay {
  const { times = TIMES, override, ...fields } = over
  const arrivalOn = fields.arrivalOn ?? '2027-01-10'
  const departureOn = fields.departureOn ?? '2027-01-12'
  const effective = effectiveStayTimes(
    {
      arrivalOn,
      departureOn,
      checkInAt: override?.checkInAt ?? null,
      checkOutAt: override?.checkOutAt ?? null,
      timesOverridden: override !== undefined,
    },
    times,
  )
  return {
    id: 'stay-1',
    shortId: 'k7qx',
    status: 'confirmed',
    apartmentId: A10,
    arrivalOn,
    departureOn,
    ...effective,
    noShowAt: null,
    checkInStatus: 'not_started',
    fallbackShownAt: null,
    ...fields,
  }
}

export const STAY_START = at('2027-01-10T13:00:00Z')
export const STAY_END = at('2027-01-12T09:00:00Z')

export function makePoint(over: Partial<AccessPoint> = {}): AccessPoint {
  return {
    id: 'ap-a10-door',
    apartmentId: A10,
    kind: 'apartment_door',
    method: 'provider_code',
    providerDeviceId: 'dev-a10',
    role: 'primary',
    showFrom: 'after_check_in',
    active: true,
    sortOrder: 10,
    ...over,
  }
}

export const A10_DOOR = makePoint()
export const A11_DOOR = makePoint({
  id: 'ap-a11-door',
  apartmentId: A11,
  providerDeviceId: 'dev-a11',
  sortOrder: 11,
})
export const LOCKBOX = makePoint({
  id: 'ap-lockbox',
  apartmentId: null,
  kind: 'lockbox',
  method: 'static_code',
  providerDeviceId: null,
  role: 'fallback',
  showFrom: 'arrival_day',
  sortOrder: 90,
})
export const ENTRANCE = makePoint({
  id: 'ap-entrance',
  apartmentId: null,
  kind: 'building_entrance',
  method: 'instructions',
  providerDeviceId: null,
  showFrom: 'always',
  sortOrder: 1,
})

export function makeGrant(over: Partial<Grant> = {}): Grant {
  return {
    id: 'grant-1',
    stayId: 'stay-1',
    accessPointId: A10_DOOR.id,
    apartmentId: A10,
    deviceId: 'dev-a10',
    replacesGrantId: null,
    providerKeyName: 'aptm-d-k7qx-1',
    pin: '480215',
    startsAt: STAY_START,
    endsAt: STAY_END,
    status: 'planned',
    revokeHeld: false,
    attempts: 0,
    deleteAttempts: 0,
    lastAttemptAt: null,
    lastError: null,
    confirmedAt: null,
    providerKeyId: null,
    firstShownAt: null,
    chatSentAt: null,
    revokeReason: null,
    revokedAt: null,
    createdAt: at('2027-01-08T13:00:00Z'),
    ...over,
  }
}

/** A random source that replays the given digits, for predictable PINs. */
export function digitsSource(digits: string): (max: number) => number {
  let i = 0
  return (max: number) => {
    const d = Number(digits[i % digits.length])
    i += 1
    return d % max
  }
}
