// The guidebook as the guest sees it (spec 3.5, the stages of spec 4): the guides visible now for the home page, one
// guide by its address, and the guide an access point links to. Who sees what is the guides module's rule
// (`isGuideVisible`); this flow only says where the stay is. A held link and a stay that is no longer booked
// (cancelled, no-show) see no guide. Guides hold no personal data; the views carry both languages and the page picks
// one, falling back to the other when a text is empty.
import {
  getPublishedGuideBySlug,
  listGuidesByIds,
  listPublishedGuides,
  readableGuideIds,
} from '#/modules/guides/index.server'
import { isGuideVisible } from '#/modules/guides'
import type {
  Bilingual,
  GuestGuideStage,
  GuideBlockContent,
  GuideCategory,
} from '#/modules/guides'
import type { GuideSummary } from '#/modules/guides/index.server'
import type { StayTimeSettings } from '#/modules/stays'
import type { FieldCipher } from '#/platform/crypto/field-encryption'
import type { AppDb } from '#/platform/db/client'
import { endOfSofiaDay } from '#/shared/sofia-time'
import { loadAccessStay } from './access-support'
import { homeStage } from './load-guest-home'

export interface GuestGuidesDeps {
  readonly db: AppDb
  readonly cipher: FieldCipher
  readonly now: () => Date
  readonly stayTimes: StayTimeSettings
}

/** A guide's title and address, for the home page list and the access page link. */
export interface GuestGuideLink {
  readonly slug: string
  readonly title: Bilingual
  readonly category: GuideCategory
}

export interface GuestGuideBlock {
  readonly id: string
  readonly block: GuideBlockContent
}

export interface GuestGuide extends GuestGuideLink {
  readonly id: string
  readonly until: number
  readonly serverNow: number
  readonly blocks: readonly GuestGuideBlock[]
}

/** What the guide rules need to know about a stay (an `AccessStay` has all of it). */
export interface GuideStayFacts {
  readonly status: string
  readonly noShowAt: Date | null
  readonly apartmentId: string | null
  readonly checkInStatus: string
  readonly arrivalOn: string
  readonly departureOn: string
  readonly checkInAt: Date | null
  readonly checkOutAt: Date | null
}

/**
 * Where the stay is for the guide rules; null when it sees no guide: a held link, a cancelled stay, a no-show, and
 * the time after the stay (from the moment the home page hides the directions, owner question 64).
 */
export function guideStageOf(
  stay: GuideStayFacts,
  held: boolean,
  now: Date,
): GuestGuideStage | null {
  if (held || stay.status !== 'confirmed' || stay.noShowAt !== null) return null
  if (homeStage(stay, now) === 'after_stay') return null
  return {
    apartmentId: stay.apartmentId,
    checkInDone:
      stay.checkInStatus === 'completed' || stay.checkInStatus === 'released',
  }
}

async function stageForStay(
  deps: GuestGuidesDeps,
  stayId: string,
  held: boolean,
) {
  const loaded = await loadAccessStay(
    deps.db,
    deps.cipher,
    stayId,
    deps.stayTimes,
  )
  if (!loaded) return null
  const now = deps.now()
  const stage = guideStageOf(loaded.stay, held, now)
  if (stage === null) return null
  const until =
    loaded.stay.checkOutAt?.getTime() ??
    endOfSofiaDay(loaded.stay.departureOn).getTime() + 1
  return { stage, until, serverNow: now.getTime() }
}

const linkOf = (guide: GuideSummary): GuestGuideLink => ({
  slug: guide.slug,
  title: guide.title,
  category: guide.category,
})

/** The guides a stay at this stage sees, in the owner's order (the home page already knows the stage). */
export async function listGuidesForStage(
  db: AppDb,
  stage: GuestGuideStage | null,
): Promise<readonly GuestGuideLink[]> {
  if (stage === null) return []
  const guides = await listPublishedGuides(db, stage.apartmentId)
  return guides.filter((guide) => isGuideVisible(guide, stage)).map(linkOf)
}

/** One guide by its address, with the blocks a guest can see; null when the stay may not see it (or it is unknown). */
export async function loadGuestGuide(
  input: {
    readonly stayId: string
    readonly held: boolean
    readonly slug: string
    readonly linkUntil: number
  },
  deps: GuestGuidesDeps,
): Promise<GuestGuide | null> {
  const window = await stageForStay(deps, input.stayId, input.held)
  if (!window) return null
  const { stage, serverNow } = window
  const until = Math.min(window.until, input.linkUntil)
  if (!Number.isFinite(until) || until <= serverNow) return null
  const guide = await getPublishedGuideBySlug(deps.db, input.slug)
  if (guide === null || !isGuideVisible(guide, stage)) return null
  return {
    ...linkOf(guide),
    id: guide.id,
    until,
    serverNow,
    blocks: guide.blocks.flatMap((stored) =>
      stored.content === null ? [] : [{ id: stored.id, block: stored.content }],
    ),
  }
}

/** The guides the access page may link, by id: only those the stay sees now. */
export async function visibleGuideLinks(
  db: AppDb,
  stage: GuestGuideStage | null,
  guideIds: readonly string[],
): Promise<ReadonlyMap<string, GuestGuideLink>> {
  if (stage === null || guideIds.length === 0) return new Map()
  const ids = [...new Set(guideIds)]
  const [guides, readable] = await Promise.all([
    listGuidesByIds(db, ids),
    readableGuideIds(db, ids),
  ])
  return new Map(
    guides
      .filter((guide) => readable.has(guide.id) && isGuideVisible(guide, stage))
      .map((guide) => [guide.id, linkOf(guide)]),
  )
}
