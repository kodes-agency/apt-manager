// The status a guest read answers when the link cannot be used: the layout's, and every page's and read's after it
// (answerRefusedOpen in open-link.ts), since a page opens the link again after the layout did. A dead link (unknown,
// revoked, expired, malformed) is a 404 and a blocked address is a 429 with `Retry-After`, as the report page already
// does. The phone's service worker (public/sw.js) deletes its saved copy of a stay on a 404 and keeps it on a 429, so
// a guest who is only throttled (many guests behind one address) never loses the saved door code. A blocked address
// gets the 429 for a dead and a malformed token alike, and for every token once it passes the lookup cap; a live link
// still opens from a blocked address below that cap (decisions 119, 121).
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
