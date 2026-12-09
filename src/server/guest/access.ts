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
import { nightContactFor } from './night-contact'
import { guestTokenInput, openLinkForRequest } from './open-link'
import { canReportProblem } from './problems-work'

// Re-exported so pages import their view types from here, never from src/flows.
export type { GuestAccessItem } from '#/flows/load-guest-access'

const NOT_FOUND = 404

/**
 * The access page plus the night contact: with a door code or the "Code not working?" button (decision 80), and from
 * the arrival day also before check-in, when no code shows yet (src/server/guest/night-contact.ts).
 */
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
    // The same gate as the "Report a problem" link: a booked stay, not held, from the arrival day.
    const isReportingOpen = await canReportProblem(services, opened)
    return {
      kind: 'ok',
      view: {
        ...page,
        emergencyPhone: nightContactFor(
          page,
          isReportingOpen,
          settings.emergencyPhone,
        ),
        serverNow: services.now(),
        canReportProblem: isReportingOpen,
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
