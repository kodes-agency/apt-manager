import type { OriginEnv } from './csrf'

interface SiteOrigins extends OriginEnv {
  readonly PREVIOUS_ADMIN_ORIGIN?: string
}

/** Redirect old bookmarks and already-delivered owner alerts. Railway terminates TLS, so
 * compare hosts including the port. Only the configured URL can supply the destination.
 * Keep guest links, webhooks, auth requests, writes and query strings out of the move. */
export function formerAdminRedirect(
  request: Request,
  readOrigins: () => SiteOrigins,
): Response | null {
  if (request.method !== 'GET' && request.method !== 'HEAD') return null
  const { host, pathname } = new URL(request.url)
  if (pathname !== '/' && !/^\/admin(?:\/|$)/i.test(pathname)) return null
  const { PREVIOUS_ADMIN_ORIGIN, BETTER_AUTH_URL, GUEST_ORIGIN } = readOrigins()
  if (!PREVIOUS_ADMIN_ORIGIN || new URL(PREVIOUS_ADMIN_ORIGIN).host !== host)
    return null
  if (new URL(BETTER_AUTH_URL).host === host) return null
  if (pathname === '/' && GUEST_ORIGIN !== BETTER_AUTH_URL) return null
  return new Response(null, {
    status: 307,
    headers: {
      location: BETTER_AUTH_URL + pathname,
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
    },
  })
}
