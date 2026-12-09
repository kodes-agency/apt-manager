// The CSRF middleware in src/start.ts (P0.4 check 7): which requests it checks and which origins it trusts. Pure.

const SAFE_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS'])
// Server-to-server callers send no Origin; each route checks its own secret header instead.
const WEBHOOK_PREFIX = '/webhooks/'

export interface CsrfRequestInfo {
  readonly handlerType: 'serverFn' | 'router'
  readonly method: string
  readonly pathname: string
}

export function shouldCheckCsrf(info: CsrfRequestInfo): boolean {
  if (info.handlerType === 'serverFn') return true
  if (SAFE_METHODS.has(info.method.toUpperCase())) return false
  return !info.pathname.startsWith(WEBHOOK_PREFIX)
}

export interface OriginEnv {
  readonly BETTER_AUTH_URL: string
  readonly GUEST_ORIGIN?: string
}

/**
 * The origins browsers may call from: the admin origin and, when set, the guest origin. Guest links may live on a
 * property-branded domain (decision 79), and the guest pages call server functions from there. Both are bare
 * origins (env.ts), so they compare as they are with what browsers send.
 */
export function trustedOrigins(env: OriginEnv): readonly string[] {
  return env.GUEST_ORIGIN === undefined
    ? [env.BETTER_AUTH_URL]
    : [env.BETTER_AUTH_URL, env.GUEST_ORIGIN]
}

interface CsrfFilterContext {
  readonly handlerType: 'serverFn' | 'router'
  readonly pathname: string
  readonly request: { readonly method: string }
}

export interface AppCsrfOptions {
  readonly filter: (ctx: CsrfFilterContext) => boolean
  readonly origin: (origin: string) => boolean
}

/**
 * Options for TanStack's createCsrfMiddleware (src/start.ts). It decides in this order:
 * 1. `Sec-Fetch-Site`, when the browser sends it: only `same-origin` passes (the default; `same-site` is refused
 *    because the admin and guest origins are separate sites, so no legitimate call is same-site).
 * 2. Otherwise `Origin`, which must be a trusted origin (compared with the public origins, not the request URL:
 *    behind Railway's edge the app sees http://).
 * 3. Otherwise the origin of `Referer`, by the same rule. Guest pages send `Referrer-Policy: same-origin`
 *    (security-headers.ts) so their own calls carry it while the token in /s/<token> never leaves the site.
 * 4. With none of the three, the request is refused, GET included (`allowRequestsWithoutOriginCheck` stays off).
 *    A server function GET is not a navigation and CORS hides its answer from another site, but some GETs have side
 *    effects (the ЕСТИ page plans rows). Guest functions are all POST (the token stays out of URLs), and they write
 *    too: every guest call records the link open, the access page marks grants shown and audits the lockbox code,
 *    and the check-in form creates its row. A page on another site could fire them
 *    with `<img src>` and `referrerpolicy="no-referrer"` in a browser without Fetch Metadata, so signal-less GETs are
 *    refused and our own pages make sure they send a signal instead (step 3).
 */
export function csrfMiddlewareOptions(
  trusted: () => readonly string[],
): AppCsrfOptions {
  return {
    filter: ({ handlerType, request, pathname }) =>
      shouldCheckCsrf({ handlerType, method: request.method, pathname }),
    origin: (origin) => trusted().includes(origin),
  }
}

/** The app's CSRF options: the trusted origins are read from the environment on each check. */
export function appCsrfOptions(readEnv: () => OriginEnv): AppCsrfOptions {
  return csrfMiddlewareOptions(() => trustedOrigins(readEnv()))
}
