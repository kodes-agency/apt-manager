// What happens to a link when its stay is cancelled, when the owner clicks "Revoke now" on a held one, and when a
// cancelled stay is booked again.
import type { GuestLinkRecord, StayForLink } from './types'

export type CancelPlan =
  | {
      readonly action: 'revoke'
      readonly linkId: string
      readonly revokedAt: Date
      readonly reason: 'cancelled'
    }
  | { readonly action: 'revoke_held'; readonly linkId: string }
  | { readonly action: 'none' }

function revokeNow(link: GuestLinkRecord, now: Date): CancelPlan {
  return {
    action: 'revoke',
    linkId: link.id,
    revokedAt: now,
    reason: 'cancelled',
  }
}

/**
 * Cancelled stay: revoke the link, unless its door code is protected (decided by the access module, passed in).
 * Then the link is only marked held, and stays working together with the code until the owner decides.
 */
export function planCancellation(input: {
  readonly link: GuestLinkRecord
  readonly codeProtected: boolean
  readonly now: Date
}): CancelPlan {
  const { link, codeProtected, now } = input
  if (link.revokedAt !== null) return { action: 'none' }
  return codeProtected
    ? { action: 'revoke_held', linkId: link.id }
    : revokeNow(link, now)
}

/** "Revoke now": ends a held link. Anything that is not held (or already revoked) is left alone. */
export function planReleaseHeld(input: {
  readonly link: GuestLinkRecord
  readonly now: Date
}): CancelPlan {
  const { link, now } = input
  if (link.revokedAt !== null || !link.revokeHeld) return { action: 'none' }
  return revokeNow(link, now)
}

export type ReinstatePlan =
  /** Clear revoke_held; same row and token, so the link the guest already has keeps working. */
  | { readonly action: 'unhold'; readonly linkId: string }
  /** Issue a new link (issueLink) and write it back; the old one stays revoked. */
  | { readonly action: 'issue' }
  | { readonly action: 'none' }

/**
 * The booked half of planLinkForStay (which the apply flow calls after every apply, so no path into "booked" is
 * missed, H2). Booked again (architecture.md 7.1, "Cancelled → confirmed: new link"): a held link was never
 * revoked, so it is simply unheld; with no live link a new one is issued. Only one link per stay may be unrevoked
 * (data-model.md), so a held link is never issued beside. Not booked: nothing here (planCancellation decides).
 * `link`: the stay's link without `revoked_at`, or its latest revoked one, or null when it never had one.
 */
export function planReinstate(input: {
  readonly link: GuestLinkRecord | null
  readonly stay: Pick<StayForLink, 'status'>
}): ReinstatePlan {
  const { link, stay } = input
  if (stay.status !== 'confirmed') return { action: 'none' }
  if (link === null || link.revokedAt !== null) return { action: 'issue' }
  return link.revokeHeld
    ? { action: 'unhold', linkId: link.id }
    : { action: 'none' }
}
