// The Content-Security-Policy and Permissions-Policy of each HTML page (architecture section 9). Pure, apart from
// createNonce. The request middleware in src/start.ts makes a fresh nonce for every request and sends cspFor's
// headers with every HTML page the router renders; everything else gets NON_HTML_CSP (src/platform/security-headers.ts).
//
// How the nonce reaches TanStack (Start 1.170.1, Router 1.171.0, router-core 1.172.0):
// - The supported way is the router option `ssr: { nonce }` (router-core RouterOptions). src/router.tsx sets it in
//   getRouter, which Start calls once per request inside the request's context, after the global request
//   middleware ran. The middleware hands the nonce over with `next({ context: { nonce } })`; getRouter reads it
//   with `getGlobalStartContext()`, which returns undefined in the browser.
// - With that option the server puts the nonce on every inline script it writes: the dehydrated router state and
//   its streamed chunks (router-core ssr/hydrationScripts), <Scripts /> and <ScriptOnce />, the head tags from
//   <HeadContent /> (scripts, inline styles), and React's own stream scripts (renderToReadableStream's `nonce`).
// - <HeadContent /> also writes <meta property="csp-nonce" content="…">; on hydration the browser router reads
//   it back into router.options.ssr.nonce (router-core load-client), so tags added after navigation match too.
//   A nonce in the page is normal (every nonced script shows it); it is never reused across responses.
// - No 'strict-dynamic': the built files are module scripts from this origin ('self'), and the only inline
//   scripts are TanStack's, which carry the nonce. 'strict-dynamic' would drop 'self' in CSP 3 browsers.
// - No inline styles: the app uses no style attributes and TanStack writes no <style> unless inline CSS is turned
//   on, so style-src stays 'self' without the nonce or 'unsafe-inline'.
//
// A page that needs more (the guest check-in page reads the ID with tesseract.js and the camera) adds sources in
// ROUTE_EXTRAS below; extras only ever add to the base policy, they never replace it.

// One list drives the type and the order of the policy, so no cast is needed to go from names back to keys.
const DIRECTIVE_NAMES = [
  'default-src',
  'script-src',
  'style-src',
  'img-src',
  'font-src',
  'connect-src',
  'manifest-src',
  'worker-src',
  'frame-ancestors',
  'base-uri',
  'object-src',
  'form-action',
] as const

type Directive = (typeof DIRECTIVE_NAMES)[number]

type Directives = Readonly<Record<Directive, ReadonlyArray<string>>>

export interface PagePolicies {
  readonly contentSecurityPolicy: string
  readonly permissionsPolicy: string
}

interface RouteExtra {
  readonly matches: (pathname: string) => boolean
  readonly sources: Readonly<Partial<Record<Directive, ReadonlyArray<string>>>>
  readonly permissionsPolicy?: string
}

// 128 bits, as CSP 3 asks for at least.
const NONCE_BYTES = 16
// Base64 only: anything else could end the source list early and smuggle in a directive.
const NONCE_SHAPE = /^[A-Za-z0-9+/]+={0,2}$/

export const BASE_PERMISSIONS_POLICY =
  'camera=(), microphone=(), geolocation=()'

/**
 * For answers that are not HTML pages (server functions, /api/auth, webhooks, /healthz, redirects, errors made
 * before the router ran): nothing may load. A JSON answer opened as a page then cannot run or fetch anything.
 */
export const NON_HTML_CSP =
  "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"

const SELF = "'self'"
const NONE = "'none'"

function basePage(nonce: string): Directives {
  return {
    'default-src': [SELF],
    'script-src': [SELF, `'nonce-${nonce}'`],
    'style-src': [SELF],
    'img-src': [SELF, 'data:'],
    'font-src': [SELF],
    // Better Auth's client calls /api/auth/* on this origin; passkeys (WebAuthn) need no CSP source.
    'connect-src': [SELF],
    'manifest-src': [SELF],
    // The service worker (public/sw.js).
    'worker-src': [SELF],
    'frame-ancestors': [NONE],
    'base-uri': [SELF],
    'object-src': [NONE],
    'form-action': [SELF],
  }
}

// /s/<token>/check-in, in any case as the router matches it; the spike's policy is in spikes/mrz-scan/scripts/serve.mjs.
const CHECK_IN_PAGE = /^\/s\/[^/]+\/check-in\/?$/i

const ROUTE_EXTRAS: ReadonlyArray<RouteExtra> = [
  {
    matches: (pathname) => CHECK_IN_PAGE.test(pathname),
    sources: {
      // tesseract.js compiles its WebAssembly; its worker is a file from this origin (workerBlobURL: false), so
      // worker-src stays 'self' with no blob:.
      // The camera shows through video.srcObject and no blob: URL is made, so img-src stays as on every page.
      'script-src': ["'wasm-unsafe-eval'"],
    },
    permissionsPolicy: 'camera=(self), microphone=(), geolocation=()',
  },
]

export function createNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(NONCE_BYTES))
  return btoa(String.fromCharCode(...bytes))
}

function withExtra(base: Directives, extra: RouteExtra): Directives {
  const merged = (name: Directive) => [
    ...base[name],
    ...(extra.sources[name] ?? []),
  ]
  return {
    'default-src': merged('default-src'),
    'script-src': merged('script-src'),
    'style-src': merged('style-src'),
    'img-src': merged('img-src'),
    'font-src': merged('font-src'),
    'connect-src': merged('connect-src'),
    'manifest-src': merged('manifest-src'),
    'worker-src': merged('worker-src'),
    'frame-ancestors': merged('frame-ancestors'),
    'base-uri': merged('base-uri'),
    'object-src': merged('object-src'),
    'form-action': merged('form-action'),
  }
}

function serialise(directives: Directives): string {
  return DIRECTIVE_NAMES.map((name) =>
    [name, ...directives[name]].join(' '),
  ).join('; ')
}

/** The headers of one HTML page: the base policy with this response's nonce, plus the extras of its route. */
export function cspFor(request: {
  readonly pathname: string
  readonly nonce: string
}): PagePolicies {
  const { pathname, nonce } = request
  if (!NONCE_SHAPE.test(nonce)) throw new Error('CSP nonce must be base64')
  const extras = ROUTE_EXTRAS.filter((extra) => extra.matches(pathname))
  const directives = extras.reduce(withExtra, basePage(nonce))
  const permissionsPolicy =
    extras
      .map((extra) => extra.permissionsPolicy)
      .filter(Boolean)
      .at(-1) ?? BASE_PERMISSIONS_POLICY
  return {
    contentSecurityPolicy: serialise(directives),
    permissionsPolicy,
  }
}
