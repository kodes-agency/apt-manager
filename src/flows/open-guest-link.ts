// Opening /s/<token> (architecture 7.2 step 1): the token's hash finds the link, the link rules say whether it may
// open, and the open is recorded. Every refusal gives the guest the same answer, so a guessed token cannot be told
// from a real but dead one; refusals are counted per client address and block it for a while (decision 121). The
// block refuses only tokens that would not open anyway: a live link is a 256-bit secret, so refusing it gains
// nothing and would lock out a guest behind a shared address. So a blocked address still costs a lookup per request;
// a second, much higher cap counts those lookups, so it cannot keep the database busy without end.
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

/**
 * The cap on token lookups from a blocked address, live links included: 300 in 10 minutes, then every token is
 * refused without a lookup for 10 minutes. A guest's pages make a few calls per screen and poll at most twice a minute,
 * so only a script reaches it. An address that is not blocked is not counted here: its refusals block it soon enough.
 */
export const GUEST_LINK_LOOKUP_LIMITS = {
  maxFailures: 300,
  windowMs: 10 * 60_000,
  blockMs: 10 * 60_000,
  maxKeys: 10_000,
} as const

export interface OpenGuestLinkDeps {
  readonly db: GuestLinksDb
  /** Schedules an independent owner update. Carries neither token nor guest details. */
  readonly onFirstOpen?: () => void
  readonly now: () => Date
  /** Counts refusals (`GUEST_LINK_LIMITS`). */
  readonly limiter: FailureLimiter
  /** Counts lookups from a blocked address, each one an event (`GUEST_LINK_LOOKUP_LIMITS`). */
  readonly lookupLimiter: FailureLimiter
}

export interface OpenGuestLinkInput {
  /** The token from the path, as received. */
  readonly token: string
  /** The client address (`X-Real-IP` from Railway's edge), or null when there is none. Never logged. */
  readonly clientKey: string | null
  /** Subresources must pass the same checks, without recording a visit or notifying the owner. */
  readonly asset?: boolean
}

export type OpenGuestLinkOutcome =
  | {
      readonly kind: 'ok'
      readonly stayId: string
      readonly linkId: string
      readonly linkUntil: number
      /** A cancelled stay with a protected code: the page shows a neutral notice. */
      readonly held: boolean
    }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'rate_limited' }

export async function openGuestLink(
  input: OpenGuestLinkInput,
  deps: OpenGuestLinkDeps,
): Promise<OpenGuestLinkOutcome> {
  const now = deps.now()
  const clientKey = input.clientKey ?? NO_ADDRESS_KEY
  if (!TOKEN_PATTERN.test(input.token)) {
    return refuse('unknown', clientKey, deps, now)
  }
  if (deps.limiter.isBlocked(clientKey, now)) {
    if (deps.lookupLimiter.isBlocked(clientKey, now)) {
      return { kind: 'rate_limited' }
    }
    countBlockedLookup(clientKey, deps, now)
  }
  const link = await findLinkByTokenHash(deps.db, hashToken(input.token))
  const resolved = resolveLink(link, now)
  if (!resolved.ok || link === null) {
    return refuse(
      resolved.ok ? 'unknown' : resolved.error,
      clientKey,
      deps,
      now,
    )
  }
  if (
    !input.asset &&
    !resolved.value.held &&
    (await recordLinkOpen(deps.db, link, now))
  )
    deps.onFirstOpen?.()
  return {
    kind: 'ok',
    stayId: resolved.value.stayId,
    linkId: link.id,
    linkUntil: link.expiresAt.getTime() + 1,
    held: resolved.value.held,
  }
}

function countBlockedLookup(
  clientKey: string,
  deps: OpenGuestLinkDeps,
  now: Date,
): void {
  deps.lookupLimiter.recordFailure(clientKey, now)
  // Logged once, when the cap is reached; the requests after it are refused without a line each.
  if (deps.lookupLimiter.isBlocked(clientKey, now)) {
    logInfo('guest_link_lookups_capped')
  }
}

function refuse(
  reason: string,
  clientKey: string,
  deps: OpenGuestLinkDeps,
  now: Date,
): OpenGuestLinkOutcome {
  // A blocked address gets the same answer for unknown, dead and malformed tokens alike.
  if (deps.limiter.isBlocked(clientKey, now)) {
    logInfo('guest_link_blocked')
    return { kind: 'rate_limited' }
  }
  deps.limiter.recordFailure(clientKey, now)
  logInfo('guest_link_refused', { reason })
  return { kind: 'unavailable' }
}
