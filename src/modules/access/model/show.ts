// What the guest's access page shows, by stage (product spec 3.4, architecture 7.3; decisions 41, 42, 70, 82, 97).
// Text shows by each access point's `show_from`; any code shows only after check-in (or release) and never after
// check-out; the lockbox is a fallback from the arrival day. The result names grants and points only: the server
// decrypts what it shows.
import { compareDays, sofiaDateOf, sofiaWallTime } from '#/shared/sofia-time'
import { windowsOverlap } from './timing'
import type { AccessPoint, AccessStay, CodeWindow, Grant } from './types'

export type ShownCode =
  /** An instructions-only point, or a code hidden at this stage (no apartment, no access). */
  | { readonly kind: 'none' }
  /** There is a code here; it shows once check-in is complete. */
  | { readonly kind: 'after_check_in' }
  /** "Your code is being prepared." */
  | { readonly kind: 'preparing' }
  /** The point's static code (`static_code_enc`). */
  | { readonly kind: 'static' }
  /** The PIN of this grant. */
  | { readonly kind: 'grant'; readonly grantId: string }

export interface ShownAccessPoint {
  readonly accessPointId: string
  readonly isFallback: boolean
  readonly code: ShownCode
}

/** `code_not_confirmed`: shown now because no code is confirmed (alert the owner, set fallback_shown_at). */
export type FallbackReason = 'code_not_confirmed' | 'shown_before'

export type GuestAccessView =
  | {
      readonly kind: 'waiting_for_apartment'
      readonly items: readonly ShownAccessPoint[]
    }
  | { readonly kind: 'no_access'; readonly items: readonly ShownAccessPoint[] }
  | {
      readonly kind: 'access'
      readonly items: readonly ShownAccessPoint[]
      /** The stay is over: no code shows any more, so the page must not promise one after check-in. */
      readonly isAfterCheckOut: boolean
      readonly fallback: FallbackReason | null
      readonly canReportCodeNotWorking: boolean
      /**
       * When "Code not working?" may be pressed, whatever the time now; null when it never may. The page re-checks
       * it against its own clock, so a page opened before check-in time offers the button once it opens.
       */
      readonly reportWindow: CodeWindow | null
    }

export interface ShowInput {
  readonly stay: AccessStay
  /** The stay's code window (timing.codeWindow); null when times are not set. */
  readonly window: CodeWindow | null
  readonly accessPoints: readonly AccessPoint[]
  /** The stay's grants, any status. */
  readonly grants: readonly Grant[]
  readonly now: Date
  /** When the guest completed check-in (`check_in.completed_at`); null or absent when not completed or released. */
  readonly checkInCompletedAt?: Date | null
}

/**
 * Right after a check-in on the arrival day, the door code is created at once (run-now) but confirmed only by a later
 * key-list read (a follow-up about a minute later, else the next 5-minute run). For this long after the check-in, a
 * door whose code is still planned or being created shows "being prepared" instead of the lockbox, so a guest at the
 * door waits at most this long for either. Longer would leave a guest outside; shorter would show the lockbox (and
 * make the owner change it) for a code that is about to work. A stay with no grant at all yet is held too (the
 * reconcile has not reached it). Other reasons for no code (a failed code, a door left without a code while another
 * got one) show the lockbox at once.
 */
export const FRESH_CHECK_IN_GRACE_MINUTES = 3
const FRESH_CHECK_IN_GRACE_MS = FRESH_CHECK_IN_GRACE_MINUTES * 60_000
const IN_FLIGHT: ReadonlySet<Grant['status']> = new Set(['planned', 'creating'])

interface Stage {
  readonly checkedIn: boolean
  readonly arrived: boolean
  /** Before check-out (or, with times unknown, not after the departure day). */
  readonly beforeCheckOut: boolean
}

const byOrder = (a: AccessPoint, b: AccessPoint): number =>
  a.sortOrder - b.sortOrder
const textOnly = (p: AccessPoint): ShownAccessPoint => ({
  accessPointId: p.id,
  isFallback: false,
  code: { kind: 'none' },
})

function showFromMet(p: AccessPoint, stage: Stage): boolean {
  if (p.showFrom === 'always') return true
  return p.showFrom === 'after_check_in' ? stage.checkedIn : stage.arrived
}

/** A held code that still opens this door for the stay's current dates (an extension or a time change). */
function stillServes(g: Grant, input: ShowInput): boolean {
  const { window, now } = input
  return (
    window !== null &&
    now.getTime() < g.endsAt.getTime() &&
    windowsOverlap(g, window)
  )
}

/**
 * A grant whose code the guest may be shown: confirmed, or sent back to `creating` by a `missing` key-list read after
 * it was confirmed (`confirmedAt` is kept). The re-create uses the same PIN, so the page keeps showing the PIN the
 * guest already has instead of "being prepared" and the lockbox for one bad read.
 */
function isShowable(g: Grant): boolean {
  return (
    g.status === 'confirmed' ||
    (g.status === 'creating' && g.confirmedAt !== null)
  )
}

/**
 * The grant to show for a door: a confirmed, not held grant. Else a held one: for a cancelled or no-show stay
 * (decision 67 keeps it), and for a booked stay while its replacement is not confirmed yet, if the held code still
 * serves the stay's dates. A guest inside keeps seeing a working code instead of "being prepared" and the lockbox.
 * A held code on another door (room move) is never shown: only this apartment's points get here.
 */
function doorCode(
  p: AccessPoint,
  input: ShowInput,
  booked: boolean,
): ShownCode {
  const ofPoint = input.grants.filter(
    (g) => g.accessPointId === p.id && isShowable(g),
  )
  const grant =
    ofPoint.find((g) => !g.revokeHeld) ??
    ofPoint.find((g) => g.revokeHeld && (!booked || stillServes(g, input)))
  // A PIN that cannot be read cannot be shown: the guest waits like for an unconfirmed code (lockbox fallback).
  return grant && grant.pin !== null
    ? { kind: 'grant', grantId: grant.id }
    : { kind: 'preparing' }
}

function codeFor(
  p: AccessPoint,
  input: ShowInput,
  stage: Stage,
  booked: boolean,
): ShownCode {
  if (p.method === 'instructions') return { kind: 'none' }
  // The link outlives the stay by a day, but a code (a fixed one too) is for the stay only: none after check-out.
  if (!stage.beforeCheckOut) return { kind: 'none' }
  if (!stage.checkedIn) return { kind: 'after_check_in' }
  return p.method === 'static_code'
    ? { kind: 'static' }
    : doorCode(p, input, booked)
}

function stageOf(input: ShowInput): Stage {
  const { stay, window, now } = input
  const today = sofiaDateOf(now)
  return {
    checkedIn:
      stay.checkInStatus === 'completed' || stay.checkInStatus === 'released',
    arrived: compareDays(today, stay.arrivalOn) >= 0,
    beforeCheckOut: window
      ? now.getTime() < window.endsAt.getTime()
      : compareDays(today, stay.departureOn) <= 0,
  }
}

/**
 * Inside the grace after a fresh check-in, either the stay has no grant at all yet (the reconcile right after
 * check-in has not reached it, or was skipped because the 5-minute job held the lease), or every waiting door has a
 * code being planned or created.
 */
function codesOnTheirWay(
  input: ShowInput,
  waiting: readonly ShownAccessPoint[],
): boolean {
  const completedAt = input.checkInCompletedAt ?? null
  if (completedAt === null) return false
  const since = input.now.getTime() - completedAt.getTime()
  if (since < 0 || since >= FRESH_CHECK_IN_GRACE_MS) return false
  if (input.grants.length === 0) return true
  return waiting.every((item) =>
    input.grants.some(
      (g) => g.accessPointId === item.accessPointId && IN_FLIGHT.has(g.status),
    ),
  )
}

function fallbackReason(
  stay: AccessStay,
  stage: Stage,
  waitingForCode: boolean,
  codesComing: boolean,
): FallbackReason | null {
  if (!stage.checkedIn || !stage.arrived || !stage.beforeCheckOut) return null
  if (stay.fallbackShownAt) return 'shown_before'
  return waitingForCode && !codesComing ? 'code_not_confirmed' : null
}

/**
 * "Code not working?": from the arrival day (Sofia), inside the code window, once the guest has a way to see codes
 * and there is a lockbox to fall back on. Null when it never may for this stay as it stands.
 */
function reportWindowOf(
  input: ShowInput,
  stage: Stage,
  hasFallback: boolean,
): CodeWindow | null {
  const { window, stay } = input
  if (!window || !hasFallback || !stage.checkedIn) return null
  const arrivalDay = sofiaWallTime(stay.arrivalOn, '00:00')
  const startsAt =
    window.startsAt.getTime() >= arrivalDay.getTime()
      ? window.startsAt
      : arrivalDay
  return { startsAt, endsAt: window.endsAt }
}

/** Whether `now` is inside the "Code not working?" window. */
function isReportOpen(window: CodeWindow | null, now: Date): boolean {
  return (
    window !== null &&
    now.getTime() >= window.startsAt.getTime() &&
    now.getTime() < window.endsAt.getTime()
  )
}

/**
 * A stay that is no longer booked (cancelled, no-show) sees only its held codes: no lockbox fallback, no "Code not
 * working?" and no door "being prepared" (a code it will never get). Its other main points stay as they are.
 */
function accessView(
  input: ShowInput,
  points: readonly AccessPoint[],
  stage: Stage,
  booked: boolean,
): GuestAccessView {
  const main = points
    .filter((p) => p.role !== 'fallback' && showFromMet(p, stage))
    .map((p) => ({
      accessPointId: p.id,
      isFallback: false,
      code: codeFor(p, input, stage, booked),
    }))
  if (!booked) {
    return {
      kind: 'access',
      items: main.filter((i) => i.code.kind !== 'preparing'),
      isAfterCheckOut: !stage.beforeCheckOut,
      fallback: null,
      canReportCodeNotWorking: false,
      reportWindow: null,
    }
  }
  // Any keypad door still without a confirmed code (entrance or apartment) means the guest may be stuck outside.
  const waiting = main.filter((i) => i.code.kind === 'preparing')
  const fallbackPoints = points.filter((p) => p.role === 'fallback')
  const fallback = fallbackReason(
    input.stay,
    stage,
    waiting.length > 0,
    codesOnTheirWay(input, waiting),
  )
  const shownFallback =
    fallback === null
      ? []
      : fallbackPoints.map((p) => ({
          accessPointId: p.id,
          isFallback: true,
          code:
            p.method === 'static_code'
              ? ({ kind: 'static' } as const)
              : ({ kind: 'none' } as const),
        }))
  const reportWindow = reportWindowOf(input, stage, fallbackPoints.length > 0)
  return {
    kind: 'access',
    items: [...main, ...shownFallback],
    isAfterCheckOut: !stage.beforeCheckOut,
    fallback,
    canReportCodeNotWorking: isReportOpen(reportWindow, input.now),
    reportWindow,
  }
}

export function guestAccessView(input: ShowInput): GuestAccessView {
  const { stay } = input
  const stage = stageOf(input)
  const active = [...input.accessPoints.filter((p) => p.active)].sort(byOrder)
  const shared = active.filter(
    (p) => p.apartmentId === null && p.role !== 'fallback',
  )
  const booked = stay.status === 'confirmed' && stay.noShowAt === null
  const held = input.grants.some(
    (g) => g.revokeHeld && g.status === 'confirmed',
  )
  if (!booked && !held) {
    return {
      kind: 'no_access',
      items: shared.filter((p) => p.showFrom === 'always').map(textOnly),
    }
  }
  if (stay.apartmentId === null) {
    return {
      kind: 'waiting_for_apartment',
      items: shared.filter((p) => showFromMet(p, stage)).map(textOnly),
    }
  }
  const mine = active.filter(
    (p) => p.apartmentId === null || p.apartmentId === stay.apartmentId,
  )
  return accessView(input, mine, stage, booked)
}
