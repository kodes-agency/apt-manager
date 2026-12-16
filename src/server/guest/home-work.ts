// The work of the guest home page, as plain functions over AppServices so it can be tested against a real database.
// home.ts opens the guest link first and then calls this with the stay it resolved to.
import { readGuestPageSettings } from '#/flows/guest-settings'
import {
  arrivalForStay,
  guideStageOf,
  listGuidesForStage,
} from '#/flows/guest-guides'
import type { GuestArrival, GuestGuideLink } from '#/flows/guest-guides'
import { loadGuestHomePage } from '#/flows/load-guest-home'
import type { GuestHomeResult } from '#/flows/load-guest-home'
import type { AppServices } from '#/flows/services'
import { logError } from '#/platform/log'
import { houseRulesOf } from './check-in-work'
import type { HouseRulesView } from './check-in-work'
import { canReportProblem } from './problems-work'
import type { OpenedStay } from './problems-work'

export type GuestHomeAnswer =
  | { readonly kind: 'unavailable' }
  | {
      readonly kind: 'ok'
      readonly result: GuestHomeResult
      readonly arrival: GuestArrival | null
      /** The guides the stay sees now (empty for the neutral notice). */
      readonly guides: readonly GuestGuideLink[]
      /** The page links "Report a problem" (arrival day until the link expires, booked stay). */
      readonly canReportProblem: boolean
      /** The house rules, when the owner highlighted some and the stay is not over: the home shows their signs. */
      readonly houseRules: HouseRulesView | null
    }

/**
 * The house rules for the home's signs. A stored value the app cannot read (edited by hand, or a schema change) makes
 * the read throw; the signs are extra on this page, so the home shows without them rather than failing for every
 * guest. The log names the stay only; the stored value is never logged.
 */
async function homeHouseRules(
  services: AppServices,
  stayId: string,
): Promise<HouseRulesView | null> {
  try {
    const rules = await houseRulesOf(services)
    return rules !== null && rules.highlights.length > 0 ? rules : null
  } catch (error) {
    logError('guest_home_house_rules_unreadable', error, { stayId })
    return null
  }
}

export async function loadGuestHomeAnswer(
  services: AppServices,
  opened: OpenedStay & { readonly linkUntil?: number },
): Promise<GuestHomeAnswer> {
  const settings = await readGuestPageSettings(services.db)
  const page = await loadGuestHomePage(opened, {
    db: services.db,
    cipher: services.cipher,
    now: services.now,
    stayTimes: settings.stayTimes,
  })
  if (page === null) return { kind: 'unavailable' }
  const { result } = page
  if (result.kind !== 'home') {
    return {
      kind: 'ok',
      result,
      guides: [],
      arrival: null,
      houseRules: null,
      canReportProblem: false,
    }
  }
  const now = services.now()
  const stage = guideStageOf(page.stay, opened.held, now)
  const [guides, houseRules, canReport, arrival] = await Promise.all([
    listGuidesForStage(services.db, stage),
    result.home.stage === 'after_stay'
      ? null
      : homeHouseRules(services, opened.stayId),
    canReportProblem(services, opened),
    arrivalForStay(services.db, page.stay, stage, opened.linkUntil, now),
  ])
  return {
    kind: 'ok',
    result,
    guides,
    arrival,
    houseRules,
    canReportProblem: canReport,
  }
}
