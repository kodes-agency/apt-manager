// The state of a link, worked out from the stored row and the time now (data-model.md, "Guest link").
import type { GuestLinkRecord } from './types'

export type LinkState =
  'active' | 'held' | 'revoked_rotated' | 'revoked_cancelled' | 'expired'

/** Works until `expiresAt` itself (it is the last millisecond of the day), so expired means strictly after. */
export function isPastExpiry(link: GuestLinkRecord, now: Date): boolean {
  return now.getTime() > link.expiresAt.getTime()
}

/**
 * Revocation wins over expiry, because it says why the link is dead. A held link (cancelled stay, protected code)
 * is not revoked yet and still works until it expires.
 */
export function linkState(link: GuestLinkRecord, now: Date): LinkState {
  if (link.revokedAt !== null) {
    return link.revokeReason === 'rotated'
      ? 'revoked_rotated'
      : 'revoked_cancelled'
  }
  if (isPastExpiry(link, now)) return 'expired'
  return link.revokeHeld ? 'held' : 'active'
}
