// The guest home page's server function: opens the link, then loads the stay's home (src/flows/load-guest-home.ts).
import { createServerFn } from '@tanstack/react-start'
import { setResponseStatus } from '@tanstack/react-start/server'
import { getServices } from '#/container'
import { loadGuestHomePage } from '#/flows/load-guest-home'
import type { GuestHomeResult } from '#/flows/load-guest-home'
import { readGuestPageSettings } from '#/flows/guest-settings'
import { guideStageOf, listGuidesForStage } from '#/flows/guest-guides'
import type { GuestGuideLink } from '#/flows/guest-guides'
import { houseRulesOf } from './check-in-work'
import type { HouseRulesView } from './check-in-work'
import { guestTokenInput, openLinkForRequest } from './open-link'
import { canReportProblem } from './problems-work'

const NOT_FOUND = 404

export type GuestHomeAnswer =
  | { readonly kind: 'unavailable' }
  | {
      readonly kind: 'ok'
      readonly result: GuestHomeResult
      /** The guides the stay sees now (empty for the neutral notice). */
      readonly guides: readonly GuestGuideLink[]
      /** The page links "Report a problem" (arrival day until the link expires, booked stay). */
      readonly canReportProblem: boolean
      /** The house rules, when the owner highlighted some and the stay is not over: the home shows their signs. */
      readonly houseRules: HouseRulesView | null
    }

export const getGuestHome = createServerFn({ method: 'GET' })
  .validator(guestTokenInput)
  .handler(async ({ data }): Promise<GuestHomeAnswer> => {
    const services = getServices()
    const opened = await openLinkForRequest(services, data.token)
    if (opened.kind !== 'ok') {
      setResponseStatus(NOT_FOUND)
      return { kind: 'unavailable' }
    }
    const settings = await readGuestPageSettings(services.db)
    const page = await loadGuestHomePage(
      { stayId: opened.stayId, held: opened.held },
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
    const { result } = page
    // The guide list reuses the stay the home page just loaded.
    const guides =
      result.kind === 'home'
        ? await listGuidesForStage(
            services.db,
            guideStageOf(page.stay, opened.held, services.now()),
          )
        : []
    const rules =
      result.kind === 'home' && result.home.stage !== 'after_stay'
        ? await houseRulesOf(services)
        : null
    return {
      kind: 'ok',
      result,
      guides,
      houseRules: rules !== null && rules.highlights.length > 0 ? rules : null,
      canReportProblem:
        result.kind === 'home' && (await canReportProblem(services, opened)),
    }
  })
