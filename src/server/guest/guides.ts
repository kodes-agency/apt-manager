// The guest guide page's server function (/s/<token>/guides/<slug>): opens the link, then loads the guide if the stay
// may see it now (src/flows/guest-guides.ts). A dead link answers like every guest page; a guide the stay may not see
// (a draft, another apartment's, an after-check-in guide before check-in, an unknown address) answers 404 too, so a
// copy saved on the phone is dropped (public/sw.js), but the page still shows the stay's navigation.
import { createServerFn } from '@tanstack/react-start'
import { setResponseStatus } from '@tanstack/react-start/server'
import { z } from 'zod'
import { getServices } from '#/container'
import { readGuestPageSettings } from '#/flows/guest-settings'
import { loadGuestGuide } from '#/flows/guest-guides'
import type { GuestGuide } from '#/flows/guest-guides'
import { SLUG_PATTERN } from '#/modules/guides'
import { guestTokenInput, openLinkForRequest } from './open-link'

// Re-exported so pages import their view types from here, never from src/flows.
export type { GuestGuide, GuestGuideLink } from '#/flows/guest-guides'

const NOT_FOUND = 404
const MAX_SLUG_INPUT = 100

export type GuestGuideAnswer =
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'ok'; readonly guide: GuestGuide }

export const getGuestGuide = createServerFn({ method: 'GET' })
  .validator(guestTokenInput.extend({ slug: z.string().max(MAX_SLUG_INPUT) }))
  .handler(async ({ data }): Promise<GuestGuideAnswer> => {
    const services = getServices()
    const opened = await openLinkForRequest(services, data.token)
    if (opened.kind !== 'ok') {
      setResponseStatus(NOT_FOUND)
      return { kind: 'unavailable' }
    }
    const guide = SLUG_PATTERN.test(data.slug)
      ? await loadGuestGuide(
          { stayId: opened.stayId, held: opened.held, slug: data.slug },
          {
            db: services.db,
            cipher: services.cipher,
            now: services.now,
            stayTimes: (await readGuestPageSettings(services.db)).stayTimes,
          },
        )
      : null
    if (guide === null) {
      setResponseStatus(NOT_FOUND)
      return { kind: 'not_found' }
    }
    return { kind: 'ok', guide }
  })
