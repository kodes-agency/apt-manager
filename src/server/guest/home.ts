// The guest home page's server function: opens the link, then loads the stay's home (home-work.ts).
import { createServerFn } from '@tanstack/react-start'
import { setResponseStatus } from '@tanstack/react-start/server'
import { getServices } from '#/container'
import { loadGuestHomeAnswer } from './home-work'
import type { GuestHomeAnswer } from './home-work'
import {
  answerRefusedOpen,
  guestTokenInput,
  openLinkForRequest,
} from './open-link'

const NOT_FOUND = 404

export const getGuestHome = createServerFn({ method: 'POST' })
  .validator(guestTokenInput)
  .handler(async ({ data }): Promise<GuestHomeAnswer> => {
    const services = getServices()
    const opened = await openLinkForRequest(services, data.token)
    if (opened.kind !== 'ok') {
      answerRefusedOpen(opened.kind)
      return { kind: 'unavailable' }
    }
    const answer = await loadGuestHomeAnswer(services, opened)
    if (answer.kind === 'unavailable') setResponseStatus(NOT_FOUND)
    return answer
  })

// The shapes the page works with, so pages import their view types from here, never from src/flows (type-only, so
// no server code reaches the browser).
export type { GuestHomeAnswer } from './home-work'
export type {
  GuestHome,
  GuestHomeResult,
  HomeNextStep,
  HomeStage,
} from '#/flows/load-guest-home'
