// Which grants should exist (architecture 7.3, "A code is wanted when"). Only provider-code points get grants;
// lockbox and instruction points are read directly by the show rules (show.ts). Eligibility (keep a grant) and
// being due (create one now) are separate, so a grant made early is never revoked just for being early.
import { endOfSofiaDay } from '#/shared/sofia-time'
import { codeWindow, isCreateDue } from './timing'
import type { WindowError } from './timing'
import type { AccessSignal } from './signals'
import type {
  AccessPoint,
  AccessSettings,
  AccessStay,
  CodeWindow,
  DeviceId,
} from './types'

export interface StayAssessment {
  readonly stay: AccessStay
  readonly window: CodeWindow | null
  readonly windowError: WindowError | null
  /** Booked, placed, not a no-show, window known and not over: its grants may exist. */
  readonly eligible: boolean
  /** Eligible and due: a missing grant is planned now. */
  readonly due: boolean
}

export interface DesiredGrant {
  readonly stayId: string
  readonly accessPointId: string
  readonly apartmentId: string
  readonly deviceId: DeviceId
  readonly window: CodeWindow
  readonly due: boolean
}

export interface DesiredInput {
  readonly stays: readonly AccessStay[]
  readonly accessPoints: readonly AccessPoint[]
  readonly settings: AccessSettings
  readonly now: Date
}

export interface DesiredResult {
  readonly desired: readonly DesiredGrant[]
  readonly assessments: ReadonlyMap<string, StayAssessment>
  readonly signals: readonly AccessSignal[]
}

type CodePoint = AccessPoint & { readonly providerDeviceId: DeviceId }

/** Active provider-code points with a device, for the apartment or shared by all apartments. */
export function codePointsFor(
  apartmentId: string,
  points: readonly AccessPoint[],
): readonly CodePoint[] {
  return points.filter(
    (p): p is CodePoint =>
      p.active &&
      p.method === 'provider_code' &&
      p.providerDeviceId !== null &&
      (p.apartmentId === null || p.apartmentId === apartmentId),
  )
}

export function assessStay(
  stay: AccessStay,
  settings: AccessSettings,
  now: Date,
): StayAssessment {
  const result = codeWindow(stay)
  const window = result.ok ? result.value : null
  const eligible =
    stay.status === 'confirmed' &&
    stay.apartmentId !== null &&
    stay.noShowAt === null &&
    window !== null &&
    now.getTime() < window.endsAt.getTime()
  const due =
    eligible &&
    isCreateDue({
      window,
      checkInStatus: stay.checkInStatus,
      leadHours: settings.leadHours,
      now,
    })
  return {
    stay,
    window,
    windowError: result.ok ? null : result.error,
    eligible,
    due,
  }
}

/** Booked but not placed, and not over yet: the owner must place it (urgent at once, whatever the arrival date). */
function isUnassigned(a: StayAssessment, now: Date): boolean {
  const { stay } = a
  const over = a.window?.endsAt ?? endOfSofiaDay(stay.departureOn)
  return (
    stay.status === 'confirmed' &&
    stay.apartmentId === null &&
    stay.noShowAt === null &&
    now.getTime() < over.getTime()
  )
}

function stateSignals(
  assessments: readonly StayAssessment[],
  now: Date,
): readonly AccessSignal[] {
  const booked = assessments.filter(
    (a) => a.stay.status === 'confirmed' && a.stay.noShowAt === null,
  )
  const timesMissing = booked.some((a) => a.windowError === 'times_not_set')
  return [
    ...booked
      .filter((a) => isUnassigned(a, now))
      .map((a): AccessSignal => ({
        kind: 'stay_unassigned',
        stayId: a.stay.id,
      })),
    ...(timesMissing ? [{ kind: 'times_not_set' } as const] : []),
    ...booked
      .filter((a) => a.windowError === 'empty_window')
      .map((a): AccessSignal => ({
        kind: 'window_invalid',
        stayId: a.stay.id,
      })),
  ]
}

/**
 * The stay-level signals alone (no room, no stay times, a window that cannot be built). They need no access point and
 * no keypad, so they can be judged while door codes are paused.
 */
export function staySignals(
  stays: readonly AccessStay[],
  settings: AccessSettings,
  now: Date,
): readonly AccessSignal[] {
  return stateSignals(
    stays.map((stay) => assessStay(stay, settings, now)),
    now,
  )
}

/** Every grant the stays want, with whether it is due now, plus stay-level signals. */
export function desiredGrants(input: DesiredInput): DesiredResult {
  const assessments = input.stays.map((stay) =>
    assessStay(stay, input.settings, input.now),
  )
  const desired = assessments.flatMap((a) => {
    const { stay, window } = a
    if (!a.eligible || !window || stay.apartmentId === null) return []
    const apartmentId = stay.apartmentId
    return codePointsFor(apartmentId, input.accessPoints).map((point) => ({
      stayId: stay.id,
      accessPointId: point.id,
      apartmentId,
      deviceId: point.providerDeviceId,
      window,
      due: a.due,
    }))
  })
  return {
    desired,
    assessments: new Map(assessments.map((a) => [a.stay.id, a])),
    signals: stateSignals(assessments, input.now),
  }
}
