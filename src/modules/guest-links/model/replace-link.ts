// "Replace link": the old link dies as rotated, a new one takes its place, and the same Beds24 info item is updated
// so Beds24 never holds two GUESTLINK items. ("Resend" changes nothing, so it has no rule here.)
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { issueLink } from './issue-link'
import type { IssueLinkError, LinkSecret } from './issue-link'
import { isPastExpiry } from './link-state'
import type { GuestLinkRecord, StayForLink } from './types'
import { writeInstructionFor } from './write-back'
import type { WriteInstruction } from './write-back'

export type { WriteInstruction } from './write-back'

export interface ReplaceInput {
  readonly current: GuestLinkRecord
  readonly stay: StayForLink
  /** The Beds24 info item id stored on the stay, if the link was ever written. */
  readonly infoItemId: number | null
  readonly graceDays: number
  readonly origin: string
  readonly now: Date
}

export interface ReplacePlan {
  readonly revoke: {
    readonly linkId: string
    readonly revokedAt: Date
    readonly reason: 'rotated'
  }
  /** The new link's row; the secret is kept apart (L1) and goes to insertLink explicitly. */
  readonly record: GuestLinkRecord
  readonly secret: LinkSecret
  /** Run under lockStayLinks; `look_up_first` means getBooking, then writeAfterLookUp (M1). */
  readonly write: WriteInstruction
}

export type ReplaceError =
  IssueLinkError | 'wrong_stay' | 'stay_not_confirmed' | 'not_active'

/**
 * Refused for a revoked or held link (a held one belongs to a cancelled stay; planLinkForStay unholds it first).
 * A link past its stored expiry is replaceable when the stay's current dates still give a future expiry (H1).
 */
export function planReplace(
  input: ReplaceInput,
): Result<ReplacePlan, ReplaceError> {
  const { current, stay, now } = input
  if (current.stayId !== stay.id) return err('wrong_stay')
  if (stay.status !== 'confirmed') return err('stay_not_confirmed')
  if (current.revokedAt !== null || current.revokeHeld) {
    return err('not_active')
  }
  const issued = issueLink({
    stayId: stay.id,
    departureOn: stay.departureOn,
    checkOutAt: stay.checkOutAt,
    graceDays: input.graceDays,
    origin: input.origin,
  })
  if (!issued.ok) return issued
  if (isPastExpiry(issued.value.record, now)) return err('not_active')
  return ok({
    revoke: { linkId: current.id, revokedAt: now, reason: 'rotated' },
    record: issued.value.record,
    secret: issued.value.secret,
    write: writeInstructionFor(input.infoItemId),
  })
}
