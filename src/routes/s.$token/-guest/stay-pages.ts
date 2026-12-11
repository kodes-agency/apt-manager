// Which pages of a stay the phone saves for offline use once the guest is checked in (decision 166): the home page,
// the access page, the report page while problems may be reported, and every guide the stay may read now. The home
// page builds the list from the data it already has (no server call of its own) and hands it to the service worker
// (public/sw.js), which accepts only these shapes under the sender's own /s/<token> and fetches them one at a time.
// Before check-in each page keeps saving only itself; after the stay nothing more is saved, and the worker's usual
// forget rules (a dead link, 30 days without a refresh) take the copies away. Pure, so it is unit-tested.
import { SLUG_PATTERN } from '#/modules/guides'
import type { HomeStage } from '#/server/guest/home'

/**
 * At most this many pages per stay, so a long guide list cannot turn one visit into a burst of page loads (each one
 * opens the link on the server, decision 121). Must match MAX_STAY_PAGES in public/sw.js (service-worker-lists.test.ts).
 */
export const MAX_STAY_PAGES = 30

/** A link token as the guest pages carry it (base64url); anything else gives no list. */
const TOKEN_SHAPE = /^[A-Za-z0-9_-]+$/

export interface StayPagesInput {
  readonly token: string
  readonly checkInDone: boolean
  readonly stage: HomeStage
  /** The home page offers "Report a problem". */
  readonly canReportProblem: boolean
  /** The guides the stay sees now, in the order the home page lists them. */
  readonly guideSlugs: readonly string[]
}

/** The paths to save, most needed first (the door code before the guides), or none. */
export function stayPagesToSave(input: StayPagesInput): readonly string[] {
  if (!input.checkInDone || input.stage === 'after_stay') return []
  if (!TOKEN_SHAPE.test(input.token)) return []
  const stay = `/s/${input.token}`
  const slugs = [...new Set(input.guideSlugs)].filter((slug) =>
    SLUG_PATTERN.test(slug),
  )
  return [
    stay,
    `${stay}/access`,
    ...(input.canReportProblem ? [`${stay}/report`] : []),
    ...slugs.map((slug) => `${stay}/guides/${slug}`),
  ].slice(0, MAX_STAY_PAGES)
}
