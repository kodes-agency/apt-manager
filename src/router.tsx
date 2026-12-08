// One router per request on the server, one for the page in the browser.
//
// The CSP nonce (src/platform/csp.ts): on the server Start calls getRouter inside the request, after the request
// middleware in src/start.ts put a fresh nonce in the context, and `ssr.nonce` puts it on every inline script the
// router and React write. In the browser getGlobalStartContext() is undefined; the router reads the nonce back
// from the page's <meta property="csp-nonce"> when it hydrates.
import { createRouter as createTanStackRouter } from '@tanstack/react-router'
import { getGlobalStartContext } from '@tanstack/react-start'
// First, so it runs before any route file builds its validators (imports run in order).
import './platform/zod-jitless'
import { DefaultNotFound, DefaultRouteError } from './router-defaults'
import { routeTree } from './routeTree.gen'

/** The request's nonce; undefined in the browser, or if the router is made outside a request. */
function requestNonce(): string | undefined {
  let context: unknown
  try {
    context = getGlobalStartContext()
  } catch {
    // Only outside a request (no start context, so no response to protect); every page is rendered inside one.
    return undefined
  }
  if (typeof context !== 'object' || context === null) return undefined
  const nonce: unknown = Reflect.get(context, 'nonce')
  return typeof nonce === 'string' ? nonce : undefined
}

export function getRouter() {
  const nonce = requestNonce()
  const router = createTanStackRouter({
    routeTree,
    ssr: nonce ? { nonce } : undefined,
    scrollRestoration: true,
    defaultPreload: 'intent',
    defaultPreloadStaleTime: 0,
    defaultErrorComponent: DefaultRouteError,
    defaultNotFoundComponent: DefaultNotFound,
  })

  return router
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
