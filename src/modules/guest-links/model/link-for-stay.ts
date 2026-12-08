// The one rule the apply flow runs after EVERY Beds24 apply: from the stay's status as it is now (not from which
// change got it there), what happens to its link. Keying on the status makes every path into or out of "booked"
// land the same way: cancelled → request → confirmed unholds a held link exactly like cancelled → confirmed (H2),
// and confirmed → request is treated like a cancellation (M2, provisional owner rule).
import { linkExpiresAt } from '#/modules/stays'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { planCancellation, planReinstate } from './cancel-link'
import type { CancelPlan, ReinstatePlan } from './cancel-link'
import { isValidGraceDays } from './issue-link'
import type { GuestLinkRecord, StayForLink } from './types'

/** `revoke` / `revoke_held` → applyCancelPlan; `unhold` → unholdLink; `issue` → issueLink + insertLink. */
export type LinkStatusPlan = CancelPlan | ReinstatePlan

export type LinkStatusError = 'invalid_grace_days' | 'wrong_stay'

export interface LinkForStayInput {
  /** The stay after the apply; `checkOutAt` is the EFFECTIVE check-out (effectiveStayTimes). */
  readonly stay: StayForLink
  /** findCurrentLink: the unrevoked link, else the newest revoked one, else null. */
  readonly link: GuestLinkRecord | null
  /** From the access module: the stay's door code is protected (7.3). Read only when the stay is not booked. */
  readonly codeProtected: boolean
  /** Setting `links.grace_days`. */
  readonly graceDays: number
  readonly now: Date
}

/**
 * Booked (confirmed): a held link is unheld (same row and token); with no unrevoked link a new one is issued,
 * unless the stay is already over (a late change to an old booking gets no link). An unrevoked link, even one
 * past its expiry, is never doubled: planExpiryUpdate moves its expiry instead.
 * Not booked (cancelled, or pending: request/inquiry): a live link is held when the code is protected, otherwise
 * revoked as `cancelled` (planCancellation). With no unrevoked link, nothing.
 * After an `unhold`, run planExpiryUpdate on the link: the stay may have come back on new dates.
 */
export function planLinkForStay(
  input: LinkForStayInput,
): Result<LinkStatusPlan, LinkStatusError> {
  const { stay, link, codeProtected, graceDays, now } = input
  if (!isValidGraceDays(graceDays)) return err('invalid_grace_days')
  if (link !== null && link.stayId !== stay.id) return err('wrong_stay')
  if (stay.status !== 'confirmed') {
    return ok(
      link === null
        ? { action: 'none' }
        : planCancellation({ link, codeProtected, now }),
    )
  }
  const reinstate = planReinstate({ link, stay })
  if (reinstate.action === 'issue' && isOver(stay, graceDays, now)) {
    return ok({ action: 'none' })
  }
  return ok(reinstate)
}

/** A link issued now would already be expired. */
function isOver(stay: StayForLink, graceDays: number, now: Date): boolean {
  return (
    linkExpiresAt(stay.departureOn, graceDays, stay.checkOutAt).getTime() <
    now.getTime()
  )
}
