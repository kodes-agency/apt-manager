// The guest guide page's server function (/s/<token>/guides/<slug>): opens the link, then loads the guide if the stay
// may see it now (guides-work.ts). A dead link answers like every guest page; a guide the stay may not see (a draft,
// another apartment's, an after-check-in guide before check-in, an unknown address) answers 404 too, so a copy saved
// on the phone is dropped (public/sw.js), but the page still shows the stay's navigation.
import { createServerFn } from '@tanstack/react-start'
import { setResponseStatus } from '@tanstack/react-start/server'
import { z } from 'zod'
import { getServices } from '#/container'
import { loadGuestGuideAnswer } from './guides-work'
import type { GuestGuideAnswer } from './guides-work'
import {
  answerRefusedOpen,
  guestTokenInput,
  openLinkForRequest,
} from './open-link'

const NOT_FOUND = 404
const MAX_SLUG_INPUT = 100

export const getGuestGuide = createServerFn({ method: 'POST' })
  .validator(guestTokenInput.extend({ slug: z.string().max(MAX_SLUG_INPUT) }))
  .handler(async ({ data }): Promise<GuestGuideAnswer> => {
    const services = getServices()
    const opened = await openLinkForRequest(services, data.token)
    if (opened.kind !== 'ok') {
      answerRefusedOpen(opened.kind)
      return { kind: 'unavailable' }
    }
    const answer = await loadGuestGuideAnswer(services, opened, data.slug)
    if (answer.kind !== 'ok') setResponseStatus(NOT_FOUND)
    return answer
  })

// The shapes the page works with, so pages import their view types from here, never from src/flows or the -work
// file (type-only, so no server code reaches the browser).
export type { GuestGuideAnswer } from './guides-work'
export type { GuestGuide, GuestGuideLink } from '#/flows/guest-guides'
