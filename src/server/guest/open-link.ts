// The first step of every guest server function (decision 122): open the link in the request's path for this
// request's client. One failure counter per process (decision 121), shared by every guest server function, so a
// scanner cannot spread its guesses over several endpoints.
import {
  getRequestHeader,
  setResponseHeader,
  setResponseStatus,
} from '@tanstack/react-start/server'
import { z } from 'zod'
import {
  GUEST_LINK_LIMITS,
  GUEST_LINK_LOOKUP_LIMITS,
  openGuestLink,
} from '#/flows/open-guest-link'
import type { OpenGuestLinkOutcome } from '#/flows/open-guest-link'
import { deliverOwnerActivity } from '#/flows/owner-push'
import { startAfterResponse } from '#/flows/scheduled/run-now'
import type { AppServices } from '#/flows/services'
import { createFailureLimiter } from '#/platform/rate-limit'
import type { FailureLimiter } from '#/platform/rate-limit'
import { shellRefusalFor } from './shell-refusal'

// Made on first use, not at import: pages import `guestTokenInput` from this file, so nothing here may run when the
// browser loads it (a module-level call would keep the server-only imports in the page bundle).
let limiter: FailureLimiter | undefined
let lookupLimiter: FailureLimiter | undefined

function guestLinkLimiter(): FailureLimiter {
  limiter ??= createFailureLimiter(GUEST_LINK_LIMITS)
  return limiter
}

function guestLinkLookupLimiter(): FailureLimiter {
  lookupLimiter ??= createFailureLimiter(GUEST_LINK_LOOKUP_LIMITS)
  return lookupLimiter
}

// Railway's edge puts the client address here (the owner sign-in limits key on it too).
const CLIENT_ADDRESS_HEADER = 'x-real-ip'
// Longer than any token (43 characters) but short, so a huge path is refused before anything else.
const MAX_TOKEN_LENGTH = 64

/**
 * The input every guest server function starts with; extend it for more fields. Guest functions are POST, reads
 * included: a GET carries its input in the URL query, and a URL with the token would land in every proxy's HTTP log.
 */
export const guestTokenInput = z.object({
  token: z.string().max(MAX_TOKEN_LENGTH),
})

function clientAddress(): string | null {
  const value = getRequestHeader(CLIENT_ADDRESS_HEADER)
  return value === undefined || value === '' ? null : value
}

/** Opens the guest link for this request. Call it inside a server function handler only (it reads the request). */
export function openLinkForRequest(
  services: AppServices,
  token: string,
  purpose: 'page' | 'asset' = 'page',
): Promise<OpenGuestLinkOutcome> {
  return openGuestLink(
    { token, clientKey: clientAddress(), asset: purpose === 'asset' },
    {
      db: services.db,
      now: services.now,
      limiter: guestLinkLimiter(),
      lookupLimiter: guestLinkLookupLimiter(),
      onFirstOpen: () =>
        startAfterResponse(() =>
          deliverOwnerActivity(services, startAfterResponse),
        ),
    },
  )
}

/**
 * Sets the status of a link that did not open: 404 for a dead link, 429 with `Retry-After` for a blocked address
 * (shell-refusal.ts). Every guest read calls it, not only the layout's: past the lookup cap a live link is refused
 * too, and a 404 would make the phone delete its saved door-code page. Call it inside a server function handler only.
 */
export function answerRefusedOpen(kind: 'unavailable' | 'rate_limited'): void {
  const refusal = shellRefusalFor(kind)
  setResponseStatus(refusal.status)
  if (refusal.retryAfterSeconds !== null)
    setResponseHeader('retry-after', String(refusal.retryAfterSeconds))
}
