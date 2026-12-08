// A stay's phase, derived from times and never stored (docs/data-model.md, "Stay"): upcoming → code window
// (check-in − `access.lead_hours`) → in stay → departed → link expired. Purge timing belongs to the purge job.
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { linkExpiresAt } from './times'

export const STAY_PHASES = [
  'upcoming',
  'code_window',
  'in_stay',
  'departed',
  'link_expired',
] as const
export type StayPhase = (typeof STAY_PHASES)[number]

const MS_PER_HOUR = 3_600_000

/** Effective times (see effectiveStayTimes) and the booked check-out day. */
export interface PhaseStay {
  readonly departureOn: string
  readonly checkInAt: Date | null
  readonly checkOutAt: Date | null
}

/** `access.lead_hours` and `links.grace_days`. */
export interface PhaseSettings {
  readonly leadHours: number
  readonly graceDays: number
}

/**
 * The phase at `now`. The lead counts real hours, so it is the same across a clock change. A late check-out
 * override moves the link expiry with it (linkExpiresAt), so the stay is "in stay" until check-out. Without times only the link expiry is
 * known, so anything earlier is 'times_not_set'.
 */
export function stayPhase(
  stay: PhaseStay,
  settings: PhaseSettings,
  now: Date,
): Result<StayPhase, 'times_not_set'> {
  if (!Number.isFinite(settings.leadHours) || settings.leadHours < 0) {
    throw new RangeError('access.lead_hours must be a number ≥ 0')
  }
  const t = now.getTime()
  const expiresAt = linkExpiresAt(
    stay.departureOn,
    settings.graceDays,
    stay.checkOutAt,
  )
  // The expiry is never before the check-out (linkExpiresAt), so past it the guest has left.
  if (t > expiresAt.getTime()) return ok('link_expired')
  if (stay.checkInAt === null || stay.checkOutAt === null) {
    return err('times_not_set')
  }
  const checkIn = stay.checkInAt.getTime()
  if (t >= stay.checkOutAt.getTime()) return ok('departed')
  if (t >= checkIn) return ok('in_stay')
  if (t >= checkIn - settings.leadHours * MS_PER_HOUR) return ok('code_window')
  return ok('upcoming')
}
