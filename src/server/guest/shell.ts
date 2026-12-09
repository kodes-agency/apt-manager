// The guest layout's server function (src/routes/s.$token/route.tsx): opens the link and tells the page whether it
// may show. Every dead link (unknown, revoked, expired, malformed) answers the same way, with the same 404, so nobody
// can tell a guessed token from a real but dead one (decisions 119, 121); a blocked address gets a 429 instead, which
// the phone's saved copy survives (src/server/guest/shell-refusal.ts). It also hands over the browser's language
// list; the page picks English or Bulgarian from it (the page code owns the languages).
import { createServerFn } from '@tanstack/react-start'
import {
  getRequestHeader,
  setResponseHeader,
  setResponseStatus,
} from '@tanstack/react-start/server'
import { getServices } from '#/container'
import { guestTokenInput, openLinkForRequest } from './open-link'
import { shellRefusalFor } from './shell-refusal'

export type GuestShell =
  | { readonly kind: 'ok'; readonly acceptLanguage: string | null }
  | { readonly kind: 'unavailable'; readonly acceptLanguage: string | null }

export const getGuestShell = createServerFn({ method: 'POST' })
  .validator(guestTokenInput)
  .handler(async ({ data }): Promise<GuestShell> => {
    const acceptLanguage = getRequestHeader('accept-language') ?? null
    const opened = await openLinkForRequest(getServices(), data.token)
    if (opened.kind === 'ok') return { kind: 'ok', acceptLanguage }
    const refusal = shellRefusalFor(opened.kind)
    setResponseStatus(refusal.status)
    if (refusal.retryAfterSeconds !== null)
      setResponseHeader('retry-after', String(refusal.retryAfterSeconds))
    return { kind: 'unavailable', acceptLanguage }
  })
