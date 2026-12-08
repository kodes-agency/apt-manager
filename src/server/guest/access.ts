// The guest access page's server functions: the page itself (door code, entrance instructions, lockbox fallback,
// night contact) and the "Code not working?" press. Both open the link first.
import { createServerFn } from '@tanstack/react-start'
import { setResponseStatus } from '@tanstack/react-start/server'
import { getServices } from '#/container'
import { readGuestPageSettings } from '#/flows/guest-settings'
import { loadGuestAccess } from '#/flows/load-guest-access'
import type { GuestAccessPage } from '#/flows/load-guest-access'
import { pressCodeNotWorking } from '#/flows/press-code-not-working'
import { deliverAlertsNow, startAfterResponse } from '#/flows/scheduled/run-now'
import type { PressOutcome } from '#/flows/press-code-not-working'
import { guestTokenInput, openLinkForRequest } from './open-link'
import { canReportProblem } from './problems-work'

const NOT_FOUND = 404

/** The access page plus the night contact, which only a screen with a door code or the button shows (decision 80). */
export interface GuestAccessScreen extends GuestAccessPage {
  readonly emergencyPhone: string | null
  /** The server's clock when the view was made: the page corrects a phone clock that runs late by it (GR-5). */
  readonly serverNow: Date
  /** The page links "Report a problem" (arrival day until the link expires, booked stay). */
  readonly canReportProblem: boolean
}

export type GuestAccessAnswer =
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'ok'; readonly view: GuestAccessScreen }

/** True when the page shows a code at a door or may offer "Code not working?", so the guest may need the night contact. */
function showsDoorCode(page: GuestAccessPage): boolean {
  return (
    page.reportWindow !== null ||
    page.items.some(
      (item) => !item.isFallback && ['pin', 'static'].includes(item.code.kind),
    )
  )
}

export const getGuestAccess = createServerFn({ method: 'GET' })
  .validator(guestTokenInput)
  .handler(async ({ data }): Promise<GuestAccessAnswer> => {
    const services = getServices()
    const opened = await openLinkForRequest(services, data.token)
    if (opened.kind !== 'ok') {
      setResponseStatus(NOT_FOUND)
      return { kind: 'unavailable' }
    }
    const settings = await readGuestPageSettings(services.db)
    const page = await loadGuestAccess(
      { stayId: opened.stayId },
      {
        db: services.db,
        cipher: services.cipher,
        now: services.now,
        stayTimes: settings.stayTimes,
      },
    )
    if (page === null) {
      setResponseStatus(NOT_FOUND)
      return { kind: 'unavailable' }
    }
    return {
      kind: 'ok',
      view: {
        ...page,
        emergencyPhone: showsDoorCode(page) ? settings.emergencyPhone : null,
        serverNow: services.now(),
        canReportProblem: await canReportProblem(services, opened),
      },
    }
  })

export type PressAnswer =
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'ok'; readonly outcome: PressOutcome['kind'] }

export const pressCodeNotWorkingFn = createServerFn({ method: 'POST' })
  .validator(guestTokenInput)
  .handler(async ({ data }): Promise<PressAnswer> => {
    const services = getServices()
    const opened = await openLinkForRequest(services, data.token)
    if (opened.kind !== 'ok') {
      setResponseStatus(NOT_FOUND)
      return { kind: 'unavailable' }
    }
    const settings = await readGuestPageSettings(services.db)
    const outcome = await pressCodeNotWorking(
      { stayId: opened.stayId },
      {
        db: services.db,
        cipher: services.cipher,
        now: services.now,
        stayTimes: settings.stayTimes,
        adminOrigin: services.adminOrigin,
        linkFailureUrgentHours: settings.linkFailureUrgentHours,
      },
    )
    // The new alert goes out now, not on the next 5-minute run, so "The host has been told" holds (GST-6). After
    // the answer and under the job's lease (src/flows/scheduled/run-now.ts): skipped while the job runs, which sends it.
    if (outcome.kind === 'reported')
      startAfterResponse(() =>
        deliverAlertsNow(services, undefined, 'code_not_working'),
      )
    return { kind: 'ok', outcome: outcome.kind }
  })
