import { blockPhotoIds, readStoredBlock } from './blocks'
import type { ArrivalDetails, Bilingual, GuideBlockContent } from './blocks'
import { isGuideVisible } from './visibility'
import type { GuestGuideStage } from './visibility'
import type { GuideCategory, GuideVisibility } from './guide'

type GuideScope = {
  readonly apartmentId: string | null
  readonly category: GuideCategory
  readonly visibility: GuideVisibility
}

/** Only an explicit block features a guide. Existing entrance notes keep their original placement. */
export function arrivalType(guide: GuideScope): 'arrival' | 'door' | null {
  if (guide.category !== 'entrance') return null
  if (guide.apartmentId !== null) return 'door'
  return guide.visibility === 'before_check_in' ? 'arrival' : null
}

export function isArrivalBlock(type: string): type is 'arrival' | 'door' {
  return type === 'arrival' || type === 'door'
}

// A later details edit must not expose the door description to another apartment.
export function arrivalScopeIssue(
  before: GuideScope,
  after: GuideScope,
  blocks: readonly { readonly type: string }[],
) {
  const route = blocks.find((b) => isArrivalBlock(b.type))
  if (
    !route ||
    (route.type === arrivalType(after) &&
      before.apartmentId === after.apartmentId)
  )
    return null
  return {
    field:
      before.apartmentId !== after.apartmentId
        ? 'apartmentId'
        : before.category !== after.category
          ? 'category'
          : 'visibility',
    message:
      'Remove the arrival or door block before changing who can see this guide.',
  }
}

export function arrivalRefusal(
  row: GuideScope,
  rows: readonly { id: string; type: string }[],
  block: GuideBlockContent,
  replaceId?: string,
): { kind: 'arrival_scope' | 'arrival_exists' } | null {
  if (!isArrivalBlock(block.type)) return null
  if (arrivalType(row) !== block.type) return { kind: 'arrival_scope' }
  if (rows.some((b) => b.id !== replaceId && isArrivalBlock(b.type)))
    return { kind: 'arrival_exists' }
  return null
}

interface SummaryRow {
  readonly guideId: string
  readonly type: string
  readonly content: unknown
}
export function summarizeBlocks(rows: readonly SummaryRow[]) {
  const counts = new Map<
    string,
    { blocks: number; photos: Set<string>; featured: boolean }
  >()
  for (const row of rows) {
    const summary = counts.get(row.guideId) ?? {
      blocks: 0,
      photos: new Set<string>(),
      featured: false,
    }
    summary.blocks++
    if (isArrivalBlock(row.type)) summary.featured = true
    if (row.type === 'steps' || row.type === 'photo') {
      const photos = blockPhotoIds(readStoredBlock(row.type, row.content))
      for (const id of photos) summary.photos.add(id)
    }
    counts.set(row.guideId, summary)
  }
  return counts
}

interface ArrivalLink {
  readonly slug: string
  readonly coverId: string | null
}

export interface ArrivalGuides {
  readonly building:
    | (ArrivalLink & { readonly hasParking: boolean } & Pick<
          ArrivalDetails,
          'address' | 'entrance' | 'pin'
        >)
    | null
  readonly door: (ArrivalLink & { readonly body: Bilingual }) | null
}

interface FeaturedRow {
  readonly guide: GuideScope & {
    readonly id: string
    readonly slug: string
    readonly status: string
  }
  readonly block: SummaryRow
}

// The first published guide in the owner's order wins for each place. Only expose
// the link, its cover and the short facts required at the building.
export function featuredGuides(
  rows: readonly FeaturedRow[],
  stage: GuestGuideStage,
): ArrivalGuides | null {
  const visible = rows.filter(({ guide }) => isGuideVisible(guide, stage))
  const summaries = summarizeBlocks(visible.map((r) => r.block))
  let building: ArrivalGuides['building'] = null
  let door: ArrivalGuides['door'] = null
  for (const { guide, block } of visible) {
    if (!isArrivalBlock(block.type) || arrivalType(guide) !== block.type)
      continue
    const saved = readStoredBlock(block.type, block.content)
    const coverId =
      summaries.get(guide.id)?.photos.values().next().value ?? null
    if (!building && saved?.type === 'arrival') {
      const { address, entrance, pin, parkingPin, car } = saved.content
      building = {
        slug: guide.slug,
        coverId,
        address,
        entrance,
        pin,
        hasParking: Boolean(parkingPin || car.en || car.bg),
      }
    }
    if (!door && saved?.type === 'door') {
      door = { slug: guide.slug, coverId, body: saved.content.body }
    }
  }
  return building || door ? { building, door } : null
}
