// The guest access page's server functions: the page itself (door code, entrance instructions, lockbox fallback,
// night contact) and the "Code not working?" press. Both open the link first, then call access-work.ts.
import { createServerFn } from '@tanstack/react-start'
import { setResponseStatus } from '@tanstack/react-start/server'
import { getServices } from '#/container'
import { loadGuestAccessAnswer, pressCodeNotWorkingAnswer } from './access-work'
import type { GuestAccessAnswer, PressAnswer } from './access-work'
import {
  answerRefusedOpen,
  guestTokenInput,
  openLinkForRequest,
} from './open-link'

const NOT_FOUND = 404

export const getGuestAccess = createServerFn({ method: 'POST' })
  .validator(guestTokenInput)
  .handler(async ({ data }): Promise<GuestAccessAnswer> => {
    const services = getServices()
    const opened = await openLinkForRequest(services, data.token)
    if (opened.kind !== 'ok') {
      answerRefusedOpen(opened.kind)
      return { kind: 'unavailable' }
    }
    const answer = await loadGuestAccessAnswer(services, opened)
    if (answer.kind === 'unavailable') setResponseStatus(NOT_FOUND)
    return answer
  })

export const pressCodeNotWorkingFn = createServerFn({ method: 'POST' })
  .validator(guestTokenInput)
  .handler(async ({ data }): Promise<PressAnswer> => {
    const services = getServices()
    const opened = await openLinkForRequest(services, data.token)
    if (opened.kind !== 'ok') {
      answerRefusedOpen(opened.kind)
      return { kind: 'unavailable' }
    }
    return pressCodeNotWorkingAnswer(services, opened)
  })

// The shapes the page works with, so pages import their view types from here, never from src/flows or the -work
// file (type-only, so no server code reaches the browser).
export type {
  GuestAccessAnswer,
  GuestAccessScreen,
  PressAnswer,
} from './access-work'
export type { GuestAccessItem } from '#/flows/load-guest-access'
