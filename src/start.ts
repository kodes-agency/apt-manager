// App-wide request middleware, outermost first:
// 0. Server-Timing: the total time of the request goes back in the `Server-Timing` header on every answer, so a slow
//    page can be split into server and network time (src/platform/server-timing.ts).
// 1. Request id: every log line written while the request is handled carries it (src/platform/log.ts), and the
//    answer returns it in `x-request-id`, so a report can be matched to its log lines (src/platform/request-id.ts).
//    The id is always the app's own; a safe incoming `x-request-id` is logged beside it as `clientRequestId`.
// 2. Security headers on every response the app produces, errors included (Nitro's route rules skip errors), and
//    Cache-Control: no-store for admin, auth, server functions and the check-in pages; private, no-cache for the
//    other guest pages (the ones the service worker may save). It also makes
//    a fresh CSP nonce per request and hands it on in the request context: src/router.tsx gives it to the router,
//    which puts it on every inline script, and the HTML page's Content-Security-Policy allows that nonce only
//    (src/platform/csp.ts).
// 3. CSRF (P0.4 check 7): server function calls and unsafe methods must come from the admin or the guest origin
//    (Sec-Fetch-Site, then Origin, then Referer; nothing at all is refused). Webhooks are exempt. See
//    appCsrfOptions in src/platform/csrf.ts.
// 4. After a domain move, redirect old owner page links before rendering the page.
// Function middleware: hideServerErrors logs an unexpected server function error and sends the browser a generic
// one (src/platform/server-fn-errors.ts).
//
// This file is also part of the browser bundle (only `.server()` bodies are removed there), so server-only reads go
// through createServerOnlyFn: otherwise the env schema and zod would ship to the browser, and zod's eval probe
// (`new Function('')`) shows up as a CSP violation on every page.
// First: Start's client entry imports this file before the router (hydrateStart.js), so a schema built anywhere
// below would reach zod before the jitless switch if it were only imported by src/router.tsx.
import '#/platform/zod-jitless'
import {
  createCsrfMiddleware,
  createMiddleware,
  createServerOnlyFn,
  createStart,
} from '@tanstack/react-start'
import { formerAdminRedirect } from '#/platform/admin-redirect'
import { createNonce } from '#/platform/csp'
import { appCsrfOptions } from '#/platform/csrf'
import { getEnv } from '#/platform/env'
import { runWithLogContext } from '#/platform/log'
import { REQUEST_ID_HEADER, requestIdsOf } from '#/platform/request-id'
import {
  cacheControlFor,
  withSecurityHeaders,
} from '#/platform/security-headers'
import {
  SERVER_TIMING_HEADER,
  serverTimingValue,
} from '#/platform/server-timing'
import { hideServerErrors } from '#/platform/server-fn-errors'

const requestIds = createMiddleware().server(async ({ next, request }) => {
  const ids = requestIdsOf(request.headers.get(REQUEST_ID_HEADER))
  const result = await runWithLogContext(ids, () => next())
  result.response.headers.set(REQUEST_ID_HEADER, ids.requestId)
  return result
})

// Outermost, so the total covers the other middleware too. Sends only the total server time (Server-Timing).
const serverTiming = createMiddleware().server(async ({ next }) => {
  const startedAt = performance.now()
  const result = await next()
  result.response.headers.set(
    SERVER_TIMING_HEADER,
    serverTimingValue(performance.now() - startedAt),
  )
  return result
})

const securityHeaders = createMiddleware().server(
  async ({ next, pathname, handlerType }) => {
    const nonce = createNonce()
    const result = await next({ context: { nonce } })
    withSecurityHeaders(result.response, {
      cacheControl: cacheControlFor({ pathname, handlerType }),
      pathname,
      // Server function answers are never pages, whatever their content type.
      page: handlerType === 'router' ? { pathname, nonce } : undefined,
    })
    return result
  },
)

const csrf = createCsrfMiddleware(appCsrfOptions(createServerOnlyFn(getEnv)))

const ownerLinks = createMiddleware().server(
  ({ handlerType, request, next }) => {
    if (handlerType === 'router') {
      const redirect = formerAdminRedirect(request, getEnv)
      if (redirect) return redirect
    }
    return next()
  },
)

export const startInstance = createStart(() => ({
  requestMiddleware: [
    serverTiming,
    requestIds,
    securityHeaders,
    csrf,
    ownerLinks,
  ],
  functionMiddleware: [hideServerErrors],
}))
