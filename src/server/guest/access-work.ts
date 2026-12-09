// The work of the guest access page, as plain functions over AppServices so it can be tested against a real database.
// access.ts opens the guest link first and then calls these with the stay it resolved to.
import { readGuestPageSettings } from '#/flows/guest-settings'
import { loadGuestAccess } from '#/flows/load-guest-access'
import type { GuestAccessPage } from '#/flows/load-guest-access'
import { pressCodeNotWorking } from '#/flows/press-code-not-working'
import type { PressOutcome } from '#/flows/press-code-not-working'
import { deliverAlertsNow, startAfterResponse } from '#/flows/scheduled/run-now'
import type { StartLater } from '#/flows/scheduled/run-now'
import type { AppServices } from '#/flows/services'
import { nightContactFor } from './night-contact'
import { canReportProblem } from './problems-work'
import type { OpenedStay } from './problems-work'

/**
 * The access page plus the night contact: with a door code or the "Code not working?" button (decision 80), and from
 * the arrival day also before check-in, when no code shows yet (src/server/guest/night-contact.ts).
 */
export interface GuestAccessScreen extends GuestAccessPage {
  readonly emergencyPhone: string | null
  /** The server's clock when the view was made: the page corrects a phone clock that runs late by it. */
  readonly serverNow: Date
  /** The page links "Report a problem" (arrival day until the link expires, booked stay). */
  readonly canReportProblem: boolean
}

export type GuestAccessAnswer =
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'ok'; readonly view: GuestAccessScreen }

export async function loadGuestAccessAnswer(
  services: AppServices,
  opened: OpenedStay,
): Promise<GuestAccessAnswer> {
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
  if (page === null) return { kind: 'unavailable' }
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
}

export type PressAnswer =
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'ok'; readonly outcome: PressOutcome['kind'] }

export async function pressCodeNotWorkingAnswer(
  services: AppServices,
  opened: OpenedStay,
  startLater: StartLater = startAfterResponse,
): Promise<PressAnswer> {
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
  // The new alert goes out now, not on the next 5-minute run, so "The host has been told" holds. After
  // the answer and under the job's lease (src/flows/scheduled/run-now.ts): skipped while the job runs, which sends it.
  if (outcome.kind === 'reported')
    startLater(() => deliverAlertsNow(services, startLater, 'code_not_working'))
  return { kind: 'ok', outcome: outcome.kind }
}
