// Reconciler step 2, per existing grant: keep it, end it, cancel it, revoke it, hold it (protected) or lift a hold,
// and which (stay, access point) slots it fills or blocks. diff.ts combines the reviews and plans new grants.
import type { GrantEvent } from './grant-state'
import { wasSent } from './grant-state'
import type { DesiredGrant, StayAssessment } from './desired'
import type { NewGrant, PinChange } from './plan-grant'
import type { PinRandom } from './pin'
import { overlapsAnotherStay } from './signals'
import type { AccessSignal } from './signals'
import { isProtected, windowMatches } from './timing'
import { isLiveStatus } from './types'
import type {
  AccessPoint,
  AccessSettings,
  AccessStay,
  DeviceId,
  Grant,
  GrantRevokeReason,
} from './types'

export type DiffAction =
  | {
      readonly kind: 'plan'
      readonly grant: NewGrant
      readonly pinChange: PinChange | null
    }
  | {
      readonly kind: 'transition'
      readonly grantId: string
      readonly event: GrantEvent
    }

export interface DiffInput {
  readonly stays: readonly AccessStay[]
  readonly accessPoints: readonly AccessPoint[]
  /** Every grant of these stays and every grant on their keypads, any status, PINs decrypted. */
  readonly grants: readonly Grant[]
  readonly settings: AccessSettings
  readonly now: Date
  /** `ACCESS_CODE_PREFIX` of this environment. */
  readonly prefix: string
  readonly random: PinRandom
  readonly newId: () => string
  /** PINs known to be on a keypad without a grant (e.g. decrypted from the last key list). */
  readonly extraTakenPins?: ReadonlyMap<DeviceId, ReadonlySet<string>>
}

export interface DiffResult {
  readonly actions: readonly DiffAction[]
  readonly signals: readonly AccessSignal[]
}

export interface Context {
  readonly input: DiffInput
  readonly desired: ReadonlyMap<string, DesiredGrant>
  readonly assessments: ReadonlyMap<string, StayAssessment>
  readonly points: ReadonlyMap<string, AccessPoint>
}

/** What one existing grant contributes. `satisfies` = its (stay, point) needs no new grant; `blocks` = none may be planned. */
export interface GrantReview {
  readonly actions: readonly DiffAction[]
  readonly signals: readonly AccessSignal[]
  readonly satisfies?: string
  readonly blocks?: string
  readonly confirms?: string
  readonly retired?: Grant
  /** A held grant the stay wants again; diff.ts lifts the hold only if no other grant takes the slot. */
  readonly releasable?: Grant
}

const NONE: GrantReview = { actions: [], signals: [] }
export const keyOf = (stayId: string, accessPointId: string): string =>
  `${stayId}|${accessPointId}`

const transition = (grantId: string, event: GrantEvent): DiffAction => ({
  kind: 'transition',
  grantId,
  event,
})

function overlaps(g: Grant, ctx: Context): boolean {
  const pointApartmentId =
    ctx.points.get(g.accessPointId)?.apartmentId ?? g.apartmentId
  return overlapsAnotherStay(
    { stayId: g.stayId, window: g, pointApartmentId },
    ctx.input.stays,
  )
}

export function heldSignal(g: Grant, ctx: Context): AccessSignal {
  return {
    kind: 'held_code',
    grantId: g.id,
    stayId: g.stayId,
    overlapsAnotherStay: overlaps(g, ctx),
  }
}

function retireReason(
  stay: AccessStay,
  g: Grant,
  point: AccessPoint | undefined,
): GrantRevokeReason {
  if (stay.status !== 'confirmed') return 'cancelled'
  if (stay.noShowAt) return 'no_show'
  if (stay.apartmentId !== g.apartmentId) return 'room_changed'
  if (!point?.active) return 'owner'
  return 'dates_changed'
}

function retire(g: Grant, stay: AccessStay, ctx: Context): GrantReview {
  const { now, settings } = ctx.input
  const reason = retireReason(stay, g, ctx.points.get(g.accessPointId))
  if (!wasSent(g))
    return {
      ...NONE,
      actions: [transition(g.id, { type: 'not_needed', at: now, reason })],
      retired: g,
    }
  if (isProtected(g, now, settings.protectHours)) {
    return {
      actions: [transition(g.id, { type: 'hold', at: now, reason })],
      signals: [heldSignal(g, ctx)],
      retired: g,
    }
  }
  return {
    ...NONE,
    actions: [transition(g.id, { type: 'revoke', at: now, reason })],
    retired: g,
  }
}

/** The stay still wants a code on this point, whatever its times: booked, not a no-show, placed where the point is. */
function stillPlaced(g: Grant, stay: AccessStay, ctx: Context): boolean {
  const point = ctx.points.get(g.accessPointId)
  if (!point?.active || point.method !== 'provider_code') return false
  const placed =
    point.apartmentId === null
      ? stay.apartmentId !== null
      : stay.apartmentId === point.apartmentId
  return stay.status === 'confirmed' && stay.noShowAt === null && placed
}

function reviewLive(g: Grant, a: StayAssessment, ctx: Context): GrantReview {
  const { now } = ctx.input
  const key = keyOf(g.stayId, g.accessPointId)
  if (now.getTime() >= g.endsAt.getTime())
    return { ...NONE, actions: [transition(g.id, { type: 'ended', at: now })] }
  // Times unknown or invalid: leave a still-wanted code alone rather than revoke on missing data. A stay that is
  // cancelled, a no-show or moved is clear without times, so its code goes the normal way.
  if (a.windowError && stillPlaced(g, a.stay, ctx))
    return { ...NONE, satisfies: key }
  const wanted = ctx.desired.get(key)
  const matches = wanted !== undefined && windowMatches(g, wanted.window, now)
  const confirms = g.status === 'confirmed' ? key : undefined
  if (g.revokeHeld) {
    return matches
      ? { ...NONE, releasable: g }
      : { ...NONE, signals: [heldSignal(g, ctx)] }
  }
  return matches
    ? { ...NONE, satisfies: key, confirms }
    : retire(g, a.stay, ctx)
}

export function reviewGrant(g: Grant, ctx: Context): GrantReview {
  const a = ctx.assessments.get(g.stayId)
  if (!a) return NONE // the stay was not passed in: never act on what we cannot see
  if (isLiveStatus(g.status)) return reviewLive(g, a, ctx)
  const key = keyOf(g.stayId, g.accessPointId)
  const wanted = ctx.desired.get(key)
  const sameWindow =
    wanted !== undefined && windowMatches(g, wanted.window, ctx.input.now)
  if (g.status === 'revoke_unverified') {
    return {
      ...NONE,
      signals: [
        {
          kind: 'revoke_unverified',
          grantId: g.id,
          stayId: g.stayId,
          overlapsAnotherStay: overlaps(g, ctx),
        },
      ],
    }
  }
  if (g.status === 'failed' && sameWindow) {
    const signal: AccessSignal = {
      kind: 'code_failed',
      stayId: g.stayId,
      accessPointId: g.accessPointId,
      grantId: g.id,
    }
    return { ...NONE, signals: [signal], blocks: key }
  }
  // The owner revoked this code: do not quietly make another one, whatever the stay's window does since (decision
  // 118, C5); "New door code" is the way to get one. Once the owner made one, that grant (live, or retired since)
  // lifts the block, so its unconfirmed alert is not hidden and a later date change gets a code as usual.
  const ownerRevoked =
    g.revokeReason === 'owner' && ['revoking', 'revoked'].includes(g.status)
  return ownerRevoked && !renewedAfter(g, ctx.input.grants)
    ? { ...NONE, blocks: key }
    : NONE
}

/** Another grant on the same stay and door that is live, or was made after `g` (by "New door code"). */
function renewedAfter(g: Grant, grants: readonly Grant[]): boolean {
  return grants.some(
    (o) =>
      o.id !== g.id &&
      o.stayId === g.stayId &&
      o.accessPointId === g.accessPointId &&
      (isLiveStatus(o.status) || o.createdAt.getTime() > g.createdAt.getTime()),
  )
}
