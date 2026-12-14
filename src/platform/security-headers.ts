// Headers sent with every response: by the request middleware in src/start.ts (pages, server functions, server
// routes, errors) and by Nitro's route rules in vite.config.ts (static files).
// Content-Security-Policy (src/platform/csp.ts):
// - HTML pages the router renders: the full policy with that response's nonce, plus the extras of the route.
// - Everything else the app answers: NON_HTML_CSP (default-src 'none').
// - Static files: SECURITY_HEADERS' policy below. A built file is the same for every request, so it cannot carry a
//   nonce, and it needs no default-src: scripts and styles ignore their own CSP, and public/sw.js runs under it, so
//   a default-src there would also limit what the service worker may fetch.
import { BASE_PERMISSIONS_POLICY, NON_HTML_CSP, cspFor } from './csp'

/** For static files; withSecurityHeaders replaces the policy and Permissions-Policy for what the app answers. */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = Object.freeze(
  {
    'strict-transport-security': 'max-age=31536000; includeSubDomains',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'content-security-policy':
      "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'",
    'permissions-policy': BASE_PERMISSIONS_POLICY,
  },
)

const NEVER_STORED_PATHS = ['/admin', '/api/auth']
// The next three must match the lists of the same names in public/sw.js (src/platform/service-worker-lists.test.ts
// compares them): what the service worker may save is what the server calls saveable.
export const SAVEABLE_PATHS: readonly string[] = ['/offline-check']
export const SAVEABLE_PREFIXES: readonly string[] = ['/s/']
/** The check-in pages list the companions' names: under /s/, but never saved on the phone. */
export const CHECK_IN_PATH = /^\/s\/[^/]+\/check-in\/?$/

export type CacheControl = 'no-store' | 'private, no-cache'

const isUnder = (pathname: string, path: string) =>
  pathname === path || pathname.startsWith(`${path}/`)

// The router matches paths in any letter case, so /ADMIN shows the admin page; every rule below compares lower case.
const normalise = (pathname: string) => pathname.toLowerCase()

/** True for the guest pages and anything else the app answers under /s/. */
export const isGuestPath = (pathname: string): boolean =>
  SAVEABLE_PREFIXES.some((prefix) => normalise(pathname).startsWith(prefix))

// A guest link carries the door code, so a page must not be indexed or leak its address through the Referer header.
// `same-origin`, not `no-referrer`: the page's own server function calls then carry a Referer, which the CSRF check
// (src/platform/csrf.ts) needs in browsers without Sec-Fetch-Site (Safari before 16.4), while links and requests to
// any other origin get none.
const GUEST_PAGE_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  'referrer-policy': 'same-origin',
  'x-robots-tag': 'noindex, nofollow',
})

/**
 * - `no-store`: admin pages, auth answers and server function results carry the owner's session or guest data, so
 *   no browser cache, proxy or service worker may keep them.
 * - `private, no-cache`: guest pages may be saved on the guest's phone (public/sw.js) but are checked with the
 *   server each time, so an online visit always shows the current door code. The check-in pages are the exception:
 *   the service worker never saves them, so they are `no-store` like the other pages with personal data.
 */
export function cacheControlFor(request: {
  readonly pathname: string
  readonly handlerType: 'serverFn' | 'router'
}): CacheControl | undefined {
  const { handlerType } = request
  const pathname = normalise(request.pathname)
  if (handlerType === 'serverFn') return 'no-store'
  if (NEVER_STORED_PATHS.some((path) => isUnder(pathname, path)))
    return 'no-store'
  if (CHECK_IN_PATH.test(pathname)) return 'no-store'
  if (
    SAVEABLE_PATHS.includes(pathname) ||
    SAVEABLE_PREFIXES.some((prefix) => pathname.startsWith(prefix))
  )
    return 'private, no-cache'
  return undefined
}

export interface SecurityHeaderOptions {
  readonly cacheControl?: CacheControl
  /** The request path. Under /s/ every answer, whatever made it, is sent with a same-origin referrer policy and noindex. */
  readonly pathname?: string
  /** The request's nonce, which the router put on its inline scripts if it rendered an HTML page. */
  readonly page?: { readonly pathname: string; readonly nonce: string }
}

const isHtml = (response: Response) =>
  /^text\/html\b/i.test(response.headers.get('content-type') ?? '')

/** An HTML page with a nonce gets the page policy; anything else may load nothing. */
function policiesFor(
  response: Response,
  page: SecurityHeaderOptions['page'],
): Record<string, string> {
  if (page && isHtml(response)) {
    const { contentSecurityPolicy, permissionsPolicy } = cspFor(page)
    return {
      'content-security-policy': contentSecurityPolicy,
      'permissions-policy': permissionsPolicy,
    }
  }
  return {
    'content-security-policy': NON_HTML_CSP,
    'permissions-policy': BASE_PERMISSIONS_POLICY,
  }
}

/**
 * Adds each header the response does not set itself (a route may set a stricter one). `no-store` always wins;
 * another Cache-Control is a default the route may override.
 */
export function withSecurityHeaders(
  response: Response,
  options: SecurityHeaderOptions = {},
): Response {
  const headers = {
    ...SECURITY_HEADERS,
    ...policiesFor(response, options.page),
  }
  for (const [name, value] of Object.entries(headers)) {
    if (!response.headers.has(name)) response.headers.set(name, value)
  }
  // Not "only if missing": a route must not be able to weaken these on a guest page.
  if (options.pathname !== undefined && isGuestPath(options.pathname)) {
    for (const [name, value] of Object.entries(GUEST_PAGE_HEADERS)) {
      response.headers.set(name, value)
    }
  }
  const { cacheControl } = options
  if (
    cacheControl === 'no-store' ||
    (cacheControl && !response.headers.has('cache-control'))
  ) {
    response.headers.set('cache-control', cacheControl)
  }
  return response
}
