// The guard behind /s/<token>: from the stored row for the token's hash, may this request in, and for which stay.
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { isPastExpiry } from './link-state'
import type { GuestLinkRecord } from './types'

/**
 * Why a request was turned away. For logs and rate limiting only: the route answers every one of these the same
 * way (GENERIC_UNAVAILABLE), so nobody can tell a guessed token from a real but dead one.
 */
export type ResolveFailure = 'unknown' | 'revoked' | 'expired'

/** The one public answer for every failure. */
export const GENERIC_UNAVAILABLE = 'link_unavailable'

export interface ResolvedLink {
  readonly stayId: string
  /** Cancelled stay with a protected code: the link still opens, the page shows a neutral notice. */
  readonly held: boolean
}

/** `link` is the row found by the token's hash, or null when there is none. */
export function resolveLink(
  link: GuestLinkRecord | null,
  now: Date,
): Result<ResolvedLink, ResolveFailure> {
  if (link === null) return err('unknown')
  if (link.revokedAt !== null) return err('revoked')
  if (isPastExpiry(link, now)) return err('expired')
  return ok({ stayId: link.stayId, held: link.revokeHeld })
}
