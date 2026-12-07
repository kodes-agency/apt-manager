// Headers sent with every response: by the request middleware in src/start.ts (pages, server functions, server
// routes, errors) and by Nitro's route rules in vite.config.ts (static files). The full CSP with script rules comes
// with the guest pages in phase 1 (architecture section 9).

export const SECURITY_HEADERS: Readonly<Record<string, string>> = Object.freeze(
  {
    'strict-transport-security': 'max-age=31536000; includeSubDomains',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'content-security-policy':
      "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'",
    'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  },
)

const NEVER_STORED_PATHS = ['/admin', '/api/auth']
// Must match SAVEABLE_PATHS and SAVEABLE_PREFIXES in public/sw.js.
const SAVEABLE_PATHS = ['/offline-check']
const SAVEABLE_PREFIXES = ['/s/']

export type CacheControl = 'no-store' | 'private, no-cache'

const isUnder = (pathname: string, path: string) =>
  pathname === path || pathname.startsWith(`${path}/`)

/**
 * - `no-store`: admin pages, auth answers and server function results carry the owner's session or guest data, so
 *   no browser cache, proxy or service worker may keep them.
 * - `private, no-cache`: guest pages may be saved on the guest's phone (public/sw.js) but are checked with the
 *   server each time, so an online visit always shows the current door code.
 */
export function cacheControlFor(request: {
  readonly pathname: string
  readonly handlerType: 'serverFn' | 'router'
}): CacheControl | undefined {
  const { pathname, handlerType } = request
  if (handlerType === 'serverFn') return 'no-store'
  if (NEVER_STORED_PATHS.some((path) => isUnder(pathname, path)))
    return 'no-store'
  if (
    SAVEABLE_PATHS.includes(pathname) ||
    SAVEABLE_PREFIXES.some((prefix) => pathname.startsWith(prefix))
  )
    return 'private, no-cache'
  return undefined
}

/**
 * Adds each header the response does not set itself (a route may set a stricter one). `no-store` always wins;
 * another Cache-Control is a default the route may override.
 */
export function withSecurityHeaders(
  response: Response,
  options: { readonly cacheControl?: CacheControl } = {},
): Response {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    if (!response.headers.has(name)) response.headers.set(name, value)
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
