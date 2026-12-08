// Alert-worthy conditions the rules find, as plain facts (decision D4: no severity here; the alerts module's
// classifyAlert decides it). Each run reports the conditions that hold now; the alerts flow opens one alert per
// condition (dedupe) and resolves those no longer reported. Every `kind` is an alerts `ALERT_KINDS` name. No
// personal data: ids, device ids and counts only (never a PIN, a name or a key name).
import { endOfSofiaDay, sofiaWallTime } from '#/shared/sofia-time'
import { codeWindow, windowsOverlap } from './timing'
import type { AccessStay, CodeWindow, DeviceId } from './types'

export type AccessSignal =
  /** Booking left in the virtual room: no code, no lockbox code (decisions 69, 82). */
  | { readonly kind: 'stay_unassigned'; readonly stayId: string }
  /** `stay.check_in_time` or `stay.check_out_time` missing: no code can be planned for some booked stay. */
  | { readonly kind: 'times_not_set' }
  /** The stay's effective check-out is not after its check-in (a bad per-stay override). */
  | { readonly kind: 'window_invalid'; readonly stayId: string }
  /**
   * The stay's code is not confirmed in time, or the keypad lists its name with another PIN (the owner checks the
   * keypad either way).
   */
  | {
      readonly kind: 'code_unconfirmed'
      readonly stayId: string
      readonly accessPointId: string
    }
  | {
      readonly kind: 'code_failed'
      readonly stayId: string
      readonly accessPointId: string
      readonly grantId: string
    }
  /** A protected code kept although no longer wanted; repeats until resolved when it overlaps another stay. */
  | {
      readonly kind: 'held_code'
      readonly grantId: string
      readonly stayId: string
      readonly overlapsAnotherStay: boolean
    }
  | {
      readonly kind: 'revoke_unverified'
      readonly grantId: string
      readonly stayId: string
      readonly overlapsAnotherStay: boolean
    }
  /** No new PIN could be made for a wanted grant (PIN length setting, or no free PIN on the keypad). */
  | {
      readonly kind: 'pin_unavailable'
      readonly stayId: string
      readonly accessPointId: string
    }
  /** A keypad with grants was missing from the key list (removed, unbound or renamed device). */
  | { readonly kind: 'device_missing'; readonly deviceId: DeviceId }
  /** The keypad lists at least KEYPAD_FULL_SHARE of its code limit. */
  | {
      readonly kind: 'keypad_nearly_full'
      readonly deviceId: DeviceId
      readonly codeCount: number
      readonly codeLimit: number
    }

export type AccessSignalKind = AccessSignal['kind']

/** Whole Sofia days, for a stay whose times cannot be worked out: wider than the real window, so overlaps err safe. */
function windowOrWholeDays(stay: AccessStay): CodeWindow {
  const window = codeWindow(stay)
  if (window.ok) return window.value
  return {
    startsAt: sofiaWallTime(stay.arrivalOn, '00:00'),
    endsAt: endOfSofiaDay(stay.departureOn),
  }
}

export interface OverlapQuery {
  readonly stayId: string
  readonly window: CodeWindow
  /** The access point's apartment; null = a shared point every stay uses. */
  readonly pointApartmentId: string | null
}

/** Whether another booked stay that uses the same door falls inside the window (a later guest at risk). */
export function overlapsAnotherStay(
  query: OverlapQuery,
  stays: readonly AccessStay[],
): boolean {
  return stays.some(
    (stay) =>
      stay.id !== query.stayId &&
      stay.status === 'confirmed' &&
      stay.noShowAt === null &&
      stay.apartmentId !== null &&
      (query.pointApartmentId === null ||
        stay.apartmentId === query.pointApartmentId) &&
      windowsOverlap(query.window, windowOrWholeDays(stay)),
  )
}
