// The guidebook as the guest sees it (spec 3.5, the stages of spec 4): the guides visible now for the home page, one
// guide by its address, and the guide an access point links to. Who sees what is the guides module's rule
// (`isGuideVisible`); this flow only says where the stay is. A held link and a stay that is no longer booked
// (cancelled, no-show) see no guide. Guides hold no personal data; the views carry both languages and the page picks
// one, falling back to the other when a text is empty.
import { createHash } from 'node:crypto'
import {
  getPublishedGuideBySlug,
  listGuidesByIds,
  listPublishedGuides,
  readableGuideIds,
  readArrivalGuides,
} from '#/modules/guides/index.server'
import { hasPlatformChat } from '#/modules/access'
import { isReportingOpen } from '#/modules/problems'
import { getArrivalApartment } from '#/modules/stays/index.server'
import { isGuideVisible, isArrivalBlock } from '#/modules/guides'
import type {
  Bilingual,
  GuestGuideStage,
  GuideBlockContent,
  GuideCategory,
} from '#/modules/guides'
import type { GuideSummary, ArrivalGuides } from '#/modules/guides/index.server'
import type { StayTimeSettings } from '#/modules/stays'
import type { FieldCipher } from '#/platform/crypto/field-encryption'
import type { AppDb } from '#/platform/db/client'
import { logErrorFields } from '#/platform/log'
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

export interface GuestArrival extends ArrivalGuides {
  /** Opaque per-stay marker. The worker must not reuse a route to an old room. */
  readonly assignment: string
  readonly apartment: {
    readonly name: string
    readonly floor: number | null
  } | null
  readonly until: number
  readonly serverNow: number
}

export interface GuestGuide extends GuestGuideLink {
  readonly arrival?: GuestArrival & {
    readonly hasBookingChat: boolean
    readonly canWrite: boolean
  }
  readonly id: string
  readonly until: number
  readonly serverNow: number
  readonly blocks: readonly GuestGuideBlock[]
}

/** What the guide rules need to know about a stay (an `AccessStay` has all of it). */
export interface GuideStayFacts {
  readonly status: string
  readonly noShowAt: Date | null
  readonly guidesClosed?: boolean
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
  if (
    held ||
    stay.status !== 'confirmed' ||
    stay.noShowAt !== null ||
    stay.guidesClosed
  )
    return null
  if (homeStage(stay, now) === 'after_stay') return null
  return {
    apartmentId: stay.apartmentId,
    checkInDone:
      stay.checkInStatus === 'completed' || stay.checkInStatus === 'released',
  }
}

/** Directions are optional. A failed guide query must never block the guest's door code. */
export async function arrivalForStay(...args: Parameters<typeof readArrival>) {
  try {
    return await readArrival(...args)
  } catch {
    logErrorFields('guest_directions_unavailable', { stayId: args[1].id })
    return null
  }
}

/** The same projection and deadline on Home, Access and the guide itself. */
async function readArrival(
  db: AppDb,
  stay: GuideStayFacts & { readonly id: string },
  stage: GuestGuideStage | null,
  linkUntil: number | undefined,
  now: Date,
): Promise<GuestArrival | null> {
  const until = Math.min(guideDeadline(stay), linkUntil ?? 0)
  if (!stage || !Number.isFinite(until) || until <= now.getTime()) return null
  const routes = await readArrivalGuides(db, stage)
  if (!routes) return null
  const apartment =
    stage.apartmentId === null
      ? null
      : await getArrivalApartment(db, stay.id, stage.apartmentId)
  if (stage.apartmentId !== null && !apartment) return null
  const assignment = createHash('sha256')
    .update(JSON.stringify([stay.id, stage.apartmentId]))
    .digest('hex')
  return { ...routes, apartment, assignment, until, serverNow: now.getTime() }
}

function guideDeadline(stay: GuideStayFacts) {
  return (
    stay.checkOutAt?.getTime() ?? endOfSofiaDay(stay.departureOn).getTime() + 1
  )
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
  return {
    stage,
    stay: loaded.stay,
    record: loaded.record,
    until: guideDeadline(loaded.stay),
    now,
  }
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
    readonly asset?: boolean
  },
  deps: GuestGuidesDeps,
): Promise<GuestGuide | null> {
  const window = await stageForStay(deps, input.stayId, input.held)
  if (!window) return null
  const { stage, now } = window
  const serverNow = now.getTime()
  const until = Math.min(window.until, input.linkUntil)
  if (!Number.isFinite(until) || until <= serverNow) return null
  const guide = await getPublishedGuideBySlug(deps.db, input.slug)
  if (guide === null || !isGuideVisible(guide, stage)) return null
  const directions = guide.blocks.some(
    (b) => b.content && isArrivalBlock(b.type),
  )
  const arrival =
    !input.asset && directions
      ? await readArrival(deps.db, window.stay, stage, until, now)
      : null
  // A concurrent reassignment can invalidate the loaded door. Do not send its blocks.
  if (!input.asset && directions && !arrival) return null
  return {
    ...linkOf(guide),
    ...(arrival
      ? {
          arrival: {
            ...arrival,
            hasBookingChat: hasPlatformChat(window.record.channel),
            canWrite: isReportingOpen(window.record, input.held, now),
          },
        }
      : {}),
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
