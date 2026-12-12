// When a door code is valid, when it is created, when it alerts and when it is protected (product spec 3.4,
// architecture 7.3). The stays module turns Sofia wall times into instants (clock changes included); hour
// offsets (lead, alert, protect) are real elapsed hours, not wall-clock hours.
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import type {
  AccessSettings,
  CheckInStatus,
  CodeWindow,
  Grant,
  GrantState,
  StayTimes,
} from './types'

const MS_PER_MINUTE = 60_000
const MS_PER_HOUR = 3_600_000

/**
 * Open question (P0.1 step 13): does SwitchBot accept a start time in the past? Until answered, a create or resend
 * after the start uses the next full minute. If P0.1 shows past starts work, set this to false.
 */
export const CLAMP_START_TO_NEXT_MINUTE = true as boolean

/**
 * Decision 38: create the code when check-in completes if that is earlier than the lead time. Open owner question
 * (decisions.md, "Open questions"): wait for the lead time anyway, to shorten an undeletable code's exposure?
 * Answering "wait" is setting this to false.
 */
export const CREATE_ON_EARLY_CHECK_IN = true as boolean

export type WindowError = 'times_not_set' | 'empty_window'

/**
 * Check-in time on the arrival day to check-out time on the departure day. Takes the EFFECTIVE times
 * (`effectiveStayTimes` in the stays module works out override versus settings); a side not set is an error.
 */
export function codeWindow(times: StayTimes): Result<CodeWindow, WindowError> {
  const { checkInAt: startsAt, checkOutAt: endsAt } = times
  if (!startsAt || !endsAt) return err('times_not_set')
  if (endsAt.getTime() <= startsAt.getTime()) return err('empty_window')
  return ok({ startsAt, endsAt })
}

/** The first full minute strictly after `now`. */
export function nextFullMinute(now: Date): Date {
  const minute = Math.floor(now.getTime() / MS_PER_MINUTE) * MS_PER_MINUTE
  return new Date(minute + MS_PER_MINUTE)
}

/** The start to send: the planned start, or the next full minute when that has passed (spec 3.4, "Validity"). */
export function clampStart(startsAt: Date, now: Date): Date {
  if (!CLAMP_START_TO_NEXT_MINUTE) return startsAt
  const earliest = nextFullMinute(now)
  return startsAt.getTime() >= earliest.getTime() ? startsAt : earliest
}

/** Check-in minus `access.lead_hours`. */
export function createDueAt(window: CodeWindow, leadHours: number): Date {
  return new Date(window.startsAt.getTime() - leadHours * MS_PER_HOUR)
}

export interface CreateDueInput {
  readonly window: CodeWindow
  readonly checkInStatus: CheckInStatus
  readonly leadHours: number
  readonly now: Date
}

/** Whether a stay's code should exist by now: lead time reached, check-in completed, or access released. */
export function isCreateDue(input: CreateDueInput): boolean {
  if (input.checkInStatus === 'released') return true
  if (CREATE_ON_EARLY_CHECK_IN && input.checkInStatus === 'completed') {
    return true
  }
  return (
    input.now.getTime() >= createDueAt(input.window, input.leadHours).getTime()
  )
}

/**
 * The code-unconfirmed alert time: the later of check-in minus `access.alert_hours` and the first create plus
 * `access.late_alert_minutes`, so a late booking is not alerted the moment its code is planned. "First create" is
 * the grant row's creation (planned), which the reconciler sends within the same run.
 */
export function unconfirmedAlertAt(
  window: CodeWindow,
  firstCreatedAt: Date | null,
  settings: Pick<AccessSettings, 'alertHours' | 'lateAlertMinutes'>,
): Date {
  const beforeArrival =
    window.startsAt.getTime() - settings.alertHours * MS_PER_HOUR
  if (!firstCreatedAt) return new Date(beforeArrival)
  const afterCreate =
    firstCreatedAt.getTime() + settings.lateAlertMinutes * MS_PER_MINUTE
  return new Date(Math.max(beforeArrival, afterCreate))
}

/** Either channel can put the PIN in the guest's hands. Keep the two timestamps independent. */
export function wasShown(
  grant: Pick<GrantState, 'firstShownAt' | 'chatSentAt'>,
): boolean {
  return grant.firstShownAt !== null || grant.chatSentAt !== null
}

/**
 * Protected = shown, and now is between check-in minus `access.protect_hours` and check-out (both included).
 * Measured on the grant's own window: that is the window the guest was told, even if Beds24 now says otherwise.
 */
export function isProtected(
  grant: Pick<
    GrantState,
    'firstShownAt' | 'chatSentAt' | 'startsAt' | 'endsAt'
  >,
  now: Date,
  protectHours: number,
): boolean {
  if (!wasShown(grant)) return false
  return inProtectionWindow(grant, now, protectHours)
}

function inProtectionWindow(
  window: CodeWindow,
  now: Date,
  protectHours: number,
): boolean {
  const from = window.startsAt.getTime() - protectHours * MS_PER_HOUR
  return now.getTime() >= from && now.getTime() <= window.endsAt.getTime()
}

/**
 * A stay's door code is protected: a door counts as shown once ANY of the stay's grants for it was shown,
 * revoked and replaced ones included (a replacement reuses the shown PIN but starts unshown); the stay is protected
 * when a grant of a shown door is inside its own protection window now. Used for the near-change alert and the held
 * link alike.
 */
export function isStayCodeProtected(
  grants: readonly Pick<
    Grant,
    'accessPointId' | 'firstShownAt' | 'chatSentAt' | 'startsAt' | 'endsAt'
  >[],
  now: Date,
  protectHours: number,
): boolean {
  const shownDoors = new Set(
    grants.filter(wasShown).map((g) => g.accessPointId),
  )
  return grants.some(
    (g) =>
      shownDoors.has(g.accessPointId) &&
      inProtectionWindow(g, now, protectHours),
  )
}

/** Two windows share some time; a check-out at the exact next check-in does not count. */
export function windowsOverlap(a: CodeWindow, b: CodeWindow): boolean {
  return (
    a.startsAt.getTime() < b.endsAt.getTime() &&
    b.startsAt.getTime() < a.endsAt.getTime()
  )
}

/**
 * Whether a grant's window still serves the wanted one. Same end; a start not before the wanted start (never open
 * the door early); and a later start only when that start is due anyway (a clamped create after the start time).
 */
export function windowMatches(
  grant: CodeWindow,
  wanted: CodeWindow,
  now: Date,
): boolean {
  if (grant.endsAt.getTime() !== wanted.endsAt.getTime()) return false
  const start = grant.startsAt.getTime()
  if (start < wanted.startsAt.getTime()) return false
  const latestAcceptable = Math.max(
    wanted.startsAt.getTime(),
    nextFullMinute(now).getTime(),
  )
  return start <= latestAcceptable
}
