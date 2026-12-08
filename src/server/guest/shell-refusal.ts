// The status the guest layout answers when the link cannot be used. A dead link (unknown, revoked, expired,
// malformed) is a 404 and a blocked address is a 429 with `Retry-After`, as the report page already does. The phone's
// service worker (public/sw.js) deletes its saved copy of a stay on a 404 and keeps it on a 429, so a guest who is
// only throttled (many guests behind one address) never loses the saved door code. The block is decided before the
// token is read, so a blocked address gets the 429 for a live, dead and malformed token alike (decisions 119, 121).
import { GUEST_LINK_LIMITS } from '#/flows/open-guest-link'

export interface ShellRefusal {
  readonly status: 404 | 429
  readonly retryAfterSeconds: number | null
}

export function shellRefusalFor(
  kind: 'unavailable' | 'rate_limited',
): ShellRefusal {
  return kind === 'rate_limited'
    ? { status: 429, retryAfterSeconds: GUEST_LINK_LIMITS.blockMs / 1000 }
    : { status: 404, retryAfterSeconds: null }
}
