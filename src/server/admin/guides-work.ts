// The guidebook editor's work (spec 3.7 "Guidebook editor"): the list of guides, one guide with its blocks, and the
// owner's changes. The checks, the slug and the audit rows are in the guides module; this file shapes plain views
// (ISO dates, apartment codes) and turns refusals into field messages for the forms.
import type { AppServices } from '#/flows/services'
import {
  addBlock,
  summarizeBlocksByGuide,
  createGuide,
  deleteBlock,
  deleteGuide,
  getGuide,
  listGuides,
  moveBlock,
  publishGuide,
  unpublishGuide,
  updateBlock,
  updateGuide,
} from '#/modules/guides/index.server'
import type {
  Bilingual,
  BlockIssue,
  GuideBlockContent,
  GuideCategory,
  GuideIssue,
  GuideStatus,
  GuideVisibility,
} from '#/modules/guides'
import type { MoveDirection } from '#/modules/guides/index.server'
import { listApartments } from '#/modules/stays/index.server'
import type { ApartmentOption } from './access-points-work'

export interface GuideListItem {
  readonly id: string
  readonly slug: string
  readonly title: Bilingual
  readonly category: GuideCategory
  /** The apartment's code; null for a shared guide. */
  readonly apartmentCode: string | null
  readonly visibility: GuideVisibility
  readonly status: GuideStatus
  readonly sortOrder: number
  readonly featured: boolean
  readonly blockCount: number
  readonly photoCount: number
  readonly coverId: string | null
  readonly updatedAt: string
}

export interface GuidesListView {
  readonly guides: readonly GuideListItem[]
  readonly apartments: readonly ApartmentOption[]
}

export async function loadGuidesList(
  services: AppServices,
): Promise<GuidesListView> {
  const [guides, counts, apartments] = await Promise.all([
    listGuides(services.db),
    summarizeBlocksByGuide(services.db),
    listApartments(services.db),
  ])
  const codes = new Map(apartments.map((a) => [a.id, a.code]))
  return {
    guides: guides.map((guide) => ({
      id: guide.id,
      slug: guide.slug,
      title: guide.title,
      category: guide.category,
      apartmentCode:
        guide.apartmentId === null
          ? null
          : (codes.get(guide.apartmentId) ?? null),
      visibility: guide.visibility,
      status: guide.status,
      sortOrder: guide.sortOrder,
      featured: counts.get(guide.id)?.featured ?? false,
      blockCount: counts.get(guide.id)?.blocks ?? 0,
      photoCount: counts.get(guide.id)?.photos.size ?? 0,
      coverId: counts.get(guide.id)?.photos.values().next().value ?? null,
      updatedAt: guide.updatedAt.toISOString(),
    })),
    apartments: apartments.map(({ id, code }) => ({ id, code })),
  }
}

export interface EditorBlock {
  readonly id: string
  readonly type: string
  /** When the block was last saved; sent back with an edit, which is refused if the block changed since. */
  readonly updatedAt: string
  /** Null for a block the editor cannot show (a video or an invalid block). */
  readonly content: GuideBlockContent | null
}

export interface GuideEditorView {
  readonly kind: 'ok'
  readonly guide: {
    readonly id: string
    readonly slug: string
    readonly title: Bilingual
    readonly category: GuideCategory
    readonly apartmentId: string | null
    readonly visibility: GuideVisibility
    readonly status: GuideStatus
    readonly sortOrder: number
    readonly publishedAt: string | null
    /** When the guide was last saved; sent back with a save, which is refused if the guide changed since. */
    readonly updatedAt: string
  }
  readonly blocks: readonly EditorBlock[]
  readonly apartments: readonly ApartmentOption[]
}

export async function loadGuideEditor(
  services: AppServices,
  guideId: string,
): Promise<GuideEditorView | { readonly kind: 'not_found' }> {
  const [record, apartments] = await Promise.all([
    getGuide(services.db, guideId),
    listApartments(services.db),
  ])
  if (record === null) return { kind: 'not_found' }
  return {
    kind: 'ok',
    guide: {
      id: record.id,
      slug: record.slug,
      title: record.title,
      category: record.category,
      apartmentId: record.apartmentId,
      visibility: record.visibility,
      status: record.status,
      sortOrder: record.sortOrder,
      publishedAt: record.publishedAt?.toISOString() ?? null,
      updatedAt: record.updatedAt.toISOString(),
    },
    blocks: record.blocks.map(({ id, type, content, updatedAt }) => ({
      id,
      type,
      updatedAt: updatedAt.toISOString(),
      content,
    })),
    apartments: apartments.map(({ id, code }) => ({ id, code })),
  }
}

/** A save's answer: done, or refused with a message per field (empty unless the values were invalid). */
export type SaveOutcome<TDone> =
  | ({ readonly ok: true } & TDone)
  | {
      readonly ok: false
      readonly kind: string
      readonly issues: Readonly<Record<string, string>>
    }

function issuesOf(
  issues: readonly (GuideIssue | BlockIssue)[],
): Readonly<Record<string, string>> {
  return Object.fromEntries(issues.map((i) => [i.field, i.message]))
}

function refused(
  error: { readonly kind: string } & {
    readonly issues?: readonly (GuideIssue | BlockIssue)[]
  },
): SaveOutcome<never> {
  return {
    ok: false,
    kind: error.kind,
    issues: error.issues ? issuesOf(error.issues) : {},
  }
}

/** An ISO time from a page as a Date; missing (a page from before the check) or unreadable means no check. */
function loadedAt(iso: string | undefined): Date | undefined {
  if (iso === undefined) return undefined
  const at = new Date(iso)
  return Number.isNaN(at.getTime()) ? undefined : at
}

export interface SavedGuideAnswer {
  readonly id: string
  readonly changed: boolean
  /** The guide's `updatedAt` after an edit, which the page sends with its next save; null for a new guide. */
  readonly updatedAt: string | null
  /** The fields as stored after an edit, which the page records with that `updatedAt`; null for a new guide. */
  readonly fields: Pick<
    GuideEditorView['guide'],
    'title' | 'category' | 'apartmentId' | 'visibility' | 'sortOrder'
  > | null
}

/**
 * `guideId` set: edit that guide; null: create a draft. `loadedUpdatedAt` is the guide's `updatedAt` the page
 * loaded: when the guide was saved again since, the save is refused as `changed_elsewhere`.
 */
export async function saveGuide(
  services: AppServices,
  guideId: string | null,
  values: unknown,
  loadedUpdatedAt?: string,
): Promise<SaveOutcome<SavedGuideAnswer>> {
  if (guideId === null) {
    const made = await createGuide(services.db, values, {
      lockWaitMs: services.lockWaitMs,
    })
    return made.ok
      ? {
          ok: true,
          id: made.value.id,
          changed: true,
          updatedAt: null,
          fields: null,
        }
      : refused(made.error)
  }
  const saved = await updateGuide(services.db, guideId, values, {
    lockWaitMs: services.lockWaitMs,
    expectedUpdatedAt: loadedAt(loadedUpdatedAt),
  })
  return saved.ok
    ? {
        ok: true,
        id: guideId,
        changed: saved.value.changed,
        updatedAt: saved.value.updatedAt.toISOString(),
        fields: saved.value.fields,
      }
    : refused(saved.error)
}

export async function setGuidePublished(
  services: AppServices,
  guideId: string,
  published: boolean,
): Promise<SaveOutcome<{ readonly changed: boolean }>> {
  const result = published
    ? await publishGuide(services.db, guideId, services.now())
    : await unpublishGuide(services.db, guideId)
  return result.ok
    ? { ok: true, changed: result.value.changed }
    : refused(result.error)
}

export async function removeGuide(
  services: AppServices,
  guideId: string,
): Promise<SaveOutcome<object>> {
  const result = await deleteGuide(services.db, guideId)
  return result.ok ? { ok: true } : refused(result.error)
}

/**
 * `blockId` set: edit that block; null: add one at the end. `loadedUpdatedAt` is the block's `updatedAt` the page
 * loaded: when the block was saved again since, the edit is refused as `changed_elsewhere`.
 */
export async function saveBlock(
  services: AppServices,
  guideId: string,
  blockId: string | null,
  value: unknown,
  loadedUpdatedAt?: string,
): Promise<SaveOutcome<{ readonly changed: boolean }>> {
  if (blockId === null) {
    const added = await addBlock(services.db, guideId, value)
    return added.ok ? { ok: true, changed: true } : refused(added.error)
  }
  const saved = await updateBlock(services.db, guideId, blockId, value, {
    expectedUpdatedAt: loadedAt(loadedUpdatedAt),
  })
  return saved.ok
    ? { ok: true, changed: saved.value.changed }
    : refused(saved.error)
}

export async function removeBlock(
  services: AppServices,
  guideId: string,
  blockId: string,
): Promise<SaveOutcome<object>> {
  const result = await deleteBlock(services.db, guideId, blockId)
  return result.ok ? { ok: true } : refused(result.error)
}

export async function shiftBlock(
  services: AppServices,
  guideId: string,
  blockId: string,
  direction: MoveDirection,
): Promise<SaveOutcome<{ readonly moved: boolean }>> {
  const result = await moveBlock(services.db, guideId, blockId, direction)
  return result.ok
    ? { ok: true, moved: result.value.moved }
    : refused(result.error)
}
