// Opening /s/<token> (architecture 7.2 step 1): the token's hash finds the link, the link rules say whether it may
// open, and the open is recorded. Every refusal gives the guest the same answer, so a guessed token cannot be told
// from a real but dead one; refusals are counted per client address and block it for a while (decision 121). The
// block refuses only tokens that would not open anyway: a live link is a 256-bit secret, so refusing it gains
// nothing and would lock out a guest behind a shared address.
import {
  findLinkByTokenHash,
  recordLinkOpen,
} from '#/modules/guest-links/index.server'
import { resolveLink } from '#/modules/guest-links'
import type { GuestLinksDb } from '#/modules/guest-links/index.server'
import { hashToken } from '#/platform/crypto/tokens'
import { logInfo } from '#/platform/log'
import type { FailureLimiter } from '#/platform/rate-limit'

/** A link token: 32 random bytes as base64url without padding (`newLinkToken`). Anything else is not looked up. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/
/** Requests without a client address (local runs) share one count. */
const NO_ADDRESS_KEY = 'no-address'

/** The guest-link limits (decision 121): 10 refusals in 10 minutes block the address for 15 minutes. */
export const GUEST_LINK_LIMITS = {
  maxFailures: 10,
  windowMs: 10 * 60_000,
  blockMs: 15 * 60_000,
  maxKeys: 10_000,
} as const

export interface OpenGuestLinkDeps {
  readonly db: GuestLinksDb
  readonly now: () => Date
  readonly limiter: FailureLimiter
}

export interface OpenGuestLinkInput {
  /** The token from the path, as received. */
  readonly token: string
  /** The client address (`X-Real-IP` from Railway's edge), or null when there is none. Never logged. */
  readonly clientKey: string | null
}

export type OpenGuestLinkOutcome =
  | {
      readonly kind: 'ok'
      readonly stayId: string
      readonly linkId: string
      /** A cancelled stay with a protected code: the page shows a neutral notice. */
      readonly held: boolean
    }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'rate_limited' }

export async function openGuestLink(
  deps: OpenGuestLinkDeps,
  input: OpenGuestLinkInput,
): Promise<OpenGuestLinkOutcome> {
  const now = deps.now()
  const clientKey = input.clientKey ?? NO_ADDRESS_KEY
  const link = TOKEN_PATTERN.test(input.token)
    ? await findLinkByTokenHash(deps.db, hashToken(input.token))
    : null
  const resolved = resolveLink(link, now)
  if (!resolved.ok || link === null) {
    // A blocked address gets the same answer for unknown, dead and malformed tokens alike.
    if (deps.limiter.isBlocked(clientKey, now)) {
      logInfo('guest_link_blocked')
      return { kind: 'rate_limited' }
    }
    deps.limiter.recordFailure(clientKey, now)
    logInfo('guest_link_refused', {
      reason: resolved.ok ? 'unknown' : resolved.error,
    })
    return { kind: 'unavailable' }
  }
  await recordLinkOpen(deps.db, link, now)
  return {
    kind: 'ok',
    stayId: resolved.value.stayId,
    linkId: link.id,
    held: resolved.value.held,
  }
}
