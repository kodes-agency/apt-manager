// Keeping a link's expiry in step with its stay (H1): dates moved, a check-out override set or removed, a held link
// brought back. The link's state is derived from `expires_at`, so a link whose old expiry has passed works again
// as soon as the new one lies in the future; a revoked link is never touched.
import { linkExpiresAt } from '#/modules/stays'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { isValidGraceDays } from './issue-link'
import type { GuestLinkRecord, StayForLink } from './types'

export type ExpiryPlan =
  | {
      readonly action: 'set_expiry'
      readonly linkId: string
      readonly expiresAt: Date
    }
  | { readonly action: 'none' }

export type ExpiryPlanError = 'invalid_grace_days' | 'wrong_stay'

export interface ExpiryInput {
  /** The stay's current link (findCurrentLink): unrevoked (active or held), or revoked, or null. */
  readonly link: GuestLinkRecord | null
  /** `checkOutAt` is the EFFECTIVE check-out (effectiveStayTimes). */
  readonly stay: Pick<StayForLink, 'id' | 'departureOn' | 'checkOutAt'>
  /** Setting `links.grace_days`. */
  readonly graceDays: number
}

/**
 * The expiry the link should have now: `linkExpiresAt(departureOn, graceDays, effective checkOutAt)`. Later and
 * earlier both allowed (dates can move either way); `none` when it already matches, or there is no unrevoked link.
 */
export function planExpiryUpdate(
  input: ExpiryInput,
): Result<ExpiryPlan, ExpiryPlanError> {
  const { link, stay, graceDays } = input
  if (!isValidGraceDays(graceDays)) return err('invalid_grace_days')
  if (link === null || link.revokedAt !== null) return ok({ action: 'none' })
  if (link.stayId !== stay.id) return err('wrong_stay')
  const expiresAt = linkExpiresAt(stay.departureOn, graceDays, stay.checkOutAt)
  if (expiresAt.getTime() === link.expiresAt.getTime()) {
    return ok({ action: 'none' })
  }
  return ok({ action: 'set_expiry', linkId: link.id, expiresAt })
}
