// The guest guide page's server function (/s/<token>/guides/<slug>): opens the link, then loads the guide if the stay
// may see it now (guides-work.ts). A dead link answers like every guest page; a guide the stay may not see (a draft,
// another apartment's, an after-check-in guide before check-in, an unknown address) answers 404 too, so a copy saved
// on the phone is dropped (public/sw.js), but the page still shows the stay's navigation.
import { createServerFn, createServerOnlyFn } from '@tanstack/react-start'
import { setResponseStatus } from '@tanstack/react-start/server'
import { z } from 'zod'
import { blockPhotoIds } from '#/modules/guides'
import { PHOTO_ID_PATTERN } from '#/modules/media'
import { readGuidePhoto } from '#/flows/guide-photos'
import { shellRefusalFor } from './shell-refusal'
import { photoResponse, photoError } from '../guide-photo-response'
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

// Subresources never trust a referrer, slug or a previous page load as authorization.
// Even a previously delivered URL must still be a member of this visible guide.
export const guestPhotoResponse = createServerOnlyFn(
  async ({
    token,
    slug,
    photoId,
  }: {
    token: string
    slug: string
    photoId: string
  }): Promise<Response> => {
    try {
      const services = getServices()
      const opened = await openLinkForRequest(services, token, 'asset')
      if (opened.kind !== 'ok') {
        const refusal = shellRefusalFor(opened.kind)
        return photoError(refusal.status, refusal.retryAfterSeconds)
      }
      if (!PHOTO_ID_PATTERN.test(photoId) || slug.length > MAX_SLUG_INPUT)
        return photoError(404)
      const answer = await loadGuestGuideAnswer(services, opened, slug, true)
      if (
        answer.kind !== 'ok' ||
        !answer.guide.blocks.some(({ block }) =>
          blockPhotoIds(block).includes(photoId),
        )
      )
        return photoError(404)
      const image = await readGuidePhoto(services, answer.guide.id, photoId)
      if (services.now().getTime() >= answer.guide.until) return photoError(404)
      return photoResponse(image, answer.guide.until)
    } catch {
      return photoError(503)
    }
  },
)

// The shapes the page works with, so pages import their view types from here, never from src/flows or the -work
// file (type-only, so no server code reaches the browser).
export type { GuestGuideAnswer } from './guides-work'
export type {
  GuestGuide,
  GuestGuideLink,
  GuestArrival,
} from '#/flows/guest-guides'
