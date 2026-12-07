// App-wide request middleware, outermost first:
// 1. Security headers on every response the app produces, errors included (Nitro's route rules skip errors), and
//    Cache-Control: no-store for admin, auth and server functions; private, no-cache for guest pages.
// 2. CSRF (P0.4 check 7): server function calls and unsafe methods must come from this origin (Sec-Fetch-Site, then
//    Origin, then Referer). Webhooks are exempt; see shouldCheckCsrf.
import {
  createCsrfMiddleware,
  createMiddleware,
  createStart,
} from '@tanstack/react-start'
import { shouldCheckCsrf } from '#/platform/csrf'
import { getEnv } from '#/platform/env'
import {
  cacheControlFor,
  withSecurityHeaders,
} from '#/platform/security-headers'

const securityHeaders = createMiddleware().server(
  async ({ next, pathname, handlerType }) => {
    const result = await next()
    withSecurityHeaders(result.response, {
      cacheControl: cacheControlFor({ pathname, handlerType }),
    })
    return result
  },
)

const csrf = createCsrfMiddleware({
  filter: ({ handlerType, request, pathname }) =>
    shouldCheckCsrf({ handlerType, method: request.method, pathname }),
  // The public origin, not the request URL: behind Railway's edge the app sees http:// while browsers send https://.
  origin: (origin) => origin === getEnv().BETTER_AUTH_URL,
})

export const startInstance = createStart(() => ({
  requestMiddleware: [securityHeaders, csrf],
}))
