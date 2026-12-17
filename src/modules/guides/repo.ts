// Postgres queries for the guidebook (data model "Guides and media"). The owner's writes run in one transaction with
// their audit row (`guide_created`, `guide_changed` with field names only, `guide_published`, `guide_unpublished`,
// `guide_deleted`); block edits are `guide_changed` with the field `blocks`. Every block is checked by its type's
// schema on the way in and again on the way out, so a stored row that no longer fits is never shown to a guest.
import {
  LOCK_WAIT_MS,
  isLockTimeout,
  lockNumberedXact,
  withLockTimeout,
} from '#/platform/db/lock-timeout'
import { readEnum } from '#/platform/db/read-enum'
import { and, asc, eq, inArray, isNull, like, or, sql } from 'drizzle-orm'
import { z } from 'zod'
import { recordAudit } from '#/modules/audit/index.server'
import type { AuditDb } from '#/modules/audit/index.server'
import type { AuditDetails } from '#/modules/audit'
import { logErrorFields } from '#/platform/log'
import { newId } from '#/shared/ids'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { MAX_GUIDE_PHOTOS } from '#/modules/media'
import { lockGuidePhotos } from '#/modules/media/index.server'
import { blockPhotoIds, parseBlockInput, readStoredBlock } from './model/blocks'
import type { Bilingual, BlockIssue, GuideBlockContent } from './model/blocks'
import { parseGuideInput, slugFromTitle, uniqueSlug } from './model/guide'
import type {
  GuideCategory,
  GuideInput,
  GuideIssue,
  GuideVisibility,
} from './model/guide'
import {
  GUIDE_CATEGORIES,
  GUIDE_STATUSES,
  GUIDE_VISIBILITIES,
} from './model/code-lists'
import type { GuideStatus } from './model/code-lists'
import {
  arrivalScopeIssue,
  arrivalRefusal,
  featuredGuides,
  summarizeBlocks,
} from './model/arrival'
import type { GuestGuideStage } from './model/visibility'
import { guide, guideBlock } from './schema'

export type GuidesDb = AuditDb

/** More blocks than this in one guide is a sign of a mistake (a double-clicked "Add"), not of a long guide. */
export const MAX_BLOCKS_PER_GUIDE = 50

const FOREIGN_KEY_VIOLATION = '23503'
/** The key of the advisory lock that serialises slug picking (any fixed number; no other code uses it). */
const SLUG_LOCK_KEY = 7_340_001
const titleSchema = z.object({ en: z.string(), bg: z.string() })

type GuideRow = typeof guide.$inferSelect
type BlockRow = typeof guideBlock.$inferSelect
type GuideField = AuditDetails<'guide_changed'>['fields'][number]

/** A guide without its blocks: the lists (admin and guest) and the access page's links. */
export interface GuideSummary {
  readonly id: string
  readonly slug: string
  readonly title: Bilingual
  readonly category: GuideCategory
  readonly apartmentId: string | null
  readonly visibility: GuideVisibility
  readonly status: GuideStatus
  readonly sortOrder: number
  readonly publishedAt: Date | null
  readonly updatedAt: Date
}

/** One stored block. `content` is null for a block this app cannot show (a video, or content that fails its checks). */
export interface StoredBlock {
  readonly id: string
  readonly type: string
  readonly content: GuideBlockContent | null
  /** When the block was last saved: an edit sends it back, and is refused if the block was saved again since. */
  readonly updatedAt: Date
}

export interface GuideRecord extends GuideSummary {
  readonly blocks: readonly StoredBlock[]
}

export type SaveGuideError =
  | { readonly kind: 'invalid'; readonly issues: readonly GuideIssue[] }
  | { readonly kind: 'unknown_apartment' }
  | { readonly kind: 'not_found' }
  /** The guide was saved again since the page loaded it: nothing was saved. */
  | { readonly kind: 'changed_elsewhere' }
  /** The guide or the slug picker stayed locked past the wait (another save in flight): nothing was saved. */
  | { readonly kind: 'busy' }

/** How long a guide save waits for its locks (default LOCK_WAIT_MS, 5 s); tests shorten it. */
export interface GuideSaveOptions {
  readonly lockWaitMs?: number
  /**
   * The guide's `updatedAt` as the page loaded it. A save over a guide saved again since is refused. Missing means
   * no check: a page from before this check sends none, and a deploy can land while the owner has the page open.
   */
  readonly expectedUpdatedAt?: Date
}

/** A guide's own fields, the ones its details form shows. */
export type GuideFields = Pick<
  GuideSummary,
  'title' | 'category' | 'apartmentId' | 'visibility' | 'sortOrder'
>

/**
 * What an edit of a guide answers; `updatedAt` is the row's after the edit, the version the page checks next, and
 * `fields` what is stored, which the page records with that version (not what was typed).
 */
export interface SavedGuide {
  readonly changed: boolean
  readonly slug: string
  readonly updatedAt: Date
  readonly fields: GuideFields
}

/** Whether the row is no longer the one the page loaded (compared to the millisecond, as the page got it). */
function isChangedSince(row: { readonly updatedAt: Date }, expected?: Date) {
  return (
    expected !== undefined && row.updatedAt.getTime() !== expected.getTime()
  )
}

/** A save's failure that is an answer, not a bug: an unknown apartment, or a lock that stayed taken. */
function saveRefusal(error: unknown): SaveGuideError | null {
  if (foreignKeyViolation(error)) return { kind: 'unknown_apartment' }
  return isLockTimeout(error) ? { kind: 'busy' } : null
}

export type SaveBlockError =
  | { readonly kind: 'arrival_scope' | 'arrival_exists' }
  | { readonly kind: 'invalid'; readonly issues: readonly BlockIssue[] }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'too_many_blocks' }
  | { readonly kind: 'photo_unavailable' }
  | { readonly kind: 'too_many_photos' }
  /** The block was saved again since the page loaded it: nothing was saved. */
  | { readonly kind: 'changed_elsewhere' }

/** A published guide keeps at least one block a guest can see: unpublish it first to empty it. */
export type DeleteBlockError =
  { readonly kind: 'not_found' } | { readonly kind: 'last_block' }

export type PublishError =
  { readonly kind: 'not_found' } | { readonly kind: 'no_blocks' }

const NOT_FOUND = { kind: 'not_found' } as const

function readTitle(row: GuideRow): Bilingual {
  const parsed = titleSchema.safeParse(row.title)
  if (parsed.success) return parsed.data
  logErrorFields('guide_title_invalid', { guideId: row.id })
  return { en: '', bg: '' }
}

function summaryOf(row: GuideRow): GuideSummary {
  return {
    id: row.id,
    slug: row.slug,
    title: readTitle(row),
    category: readEnum(GUIDE_CATEGORIES, row.category, 'guide.category'),
    apartmentId: row.apartmentId,
    visibility: readEnum(
      GUIDE_VISIBILITIES,
      row.visibility,
      'guide.visibility',
    ),
    status: readEnum(GUIDE_STATUSES, row.status, 'guide.status'),
    sortOrder: row.sortOrder,
    publishedAt: row.publishedAt,
    updatedAt: row.updatedAt,
  }
}

function blockOf(row: BlockRow): StoredBlock {
  const content = readStoredBlock(row.type, row.content)
  if (content === null && row.type !== 'video')
    logErrorFields('guide_block_invalid', { blockId: row.id, type: row.type })
  return { id: row.id, type: row.type, content, updatedAt: row.updatedAt }
}

const GUIDE_ORDER = [asc(guide.sortOrder), asc(guide.slug)] as const

// ---------------------------------------------------------------------------------------------------------------
// Reads

/** One query binds a thumbnail, its instructions and their visibility to the same snapshot. */
export async function readArrivalGuides(db: GuidesDb, stage: GuestGuideStage) {
  const shared = isNull(guide.apartmentId)
  // Ordinary entrance notes can have many illustrated steps. Skip them altogether.
  const routes = db
    .select({ id: guideBlock.guideId })
    .from(guideBlock)
    .where(inArray(guideBlock.type, ['arrival', 'door']))
  const rows = await db
    .select({ guide, block: guideBlock })
    .from(guide)
    .innerJoin(guideBlock, eq(guide.id, guideBlock.guideId))
    .where(
      and(
        inArray(guide.id, routes),
        eq(guide.category, 'entrance'),
        eq(guide.status, 'published'),
        stage.apartmentId === null
          ? shared
          : or(shared, eq(guide.apartmentId, stage.apartmentId)),
        inArray(guideBlock.type, ['arrival', 'door', 'photo', 'steps']),
      ),
    )
    .orderBy(...GUIDE_ORDER, asc(guideBlock.sortOrder), asc(guideBlock.id))
  return featuredGuides(
    rows.map((row) => ({ guide: summaryOf(row.guide), block: row.block })),
    stage,
  )
}

/** Every guide, drafts too, in the owner's order. */
export async function listGuides(
  db: GuidesDb,
): Promise<readonly GuideSummary[]> {
  const rows = await db
    .select()
    .from(guide)
    .orderBy(...GUIDE_ORDER)
  return rows.map(summaryOf)
}

/** Just the count and first picture for the owner library. Never send block contents with the list. */
export async function summarizeBlocksByGuide(db: GuidesDb) {
  const rows = await db
    .select({
      guideId: guideBlock.guideId,
      type: guideBlock.type,
      content: sql<unknown>`case when ${guideBlock.type} in ('photo','steps') then ${guideBlock.content} end`,
    })
    .from(guideBlock)
    .orderBy(
      asc(guideBlock.guideId),
      asc(guideBlock.sortOrder),
      asc(guideBlock.id),
    )
  return summarizeBlocks(rows)
}

export async function guideExists(db: GuidesDb, id: string) {
  const rows = await db
    .select({ id: guide.id })
    .from(guide)
    .where(eq(guide.id, id))
  return rows.length === 1
}

async function blocksOf(
  db: GuidesDb,
  guideId: string,
): Promise<readonly StoredBlock[]> {
  const rows = await blockRowsOf(db, guideId)
  return rows.map(blockOf)
}

export async function getGuide(
  db: GuidesDb,
  id: string,
): Promise<GuideRecord | null> {
  const row = (await db.select().from(guide).where(eq(guide.id, id))).at(0)
  if (row === undefined) return null
  return { ...summaryOf(row), blocks: await blocksOf(db, id) }
}

/** The published guides a stay in `apartmentId` may see by place: the shared ones and that apartment's. */
export async function listPublishedGuides(
  db: GuidesDb,
  apartmentId: string | null,
): Promise<readonly GuideSummary[]> {
  const place =
    apartmentId === null
      ? isNull(guide.apartmentId)
      : or(isNull(guide.apartmentId), eq(guide.apartmentId, apartmentId))
  const rows = await db
    .select()
    .from(guide)
    .where(and(eq(guide.status, 'published'), place))
    .orderBy(...GUIDE_ORDER)
  const readable = await readableGuideIds(
    db,
    rows.map((row) => row.id),
  )
  return rows.filter((row) => readable.has(row.id)).map(summaryOf)
}

/**
 * Of these guides, the ones with at least one block a guest can see. A published guide with none (its blocks were
 * removed by hand, or no longer pass their checks) shows an empty page, so guests are not shown it at all.
 */
export async function readableGuideIds(
  db: GuidesDb,
  ids: readonly string[],
): Promise<ReadonlySet<string>> {
  if (ids.length === 0) return new Set()
  const rows = await db
    .select()
    .from(guideBlock)
    .where(inArray(guideBlock.guideId, [...ids]))
  return new Set(
    rows
      .filter((row) => readStoredBlock(row.type, row.content) !== null)
      .map((row) => row.guideId),
  )
}

/** A published guide with its blocks, by its address; null for a draft, an unknown slug or a guide with nothing to show. */
export async function getPublishedGuideBySlug(
  db: GuidesDb,
  slug: string,
): Promise<GuideRecord | null> {
  const row = (
    await db
      .select()
      .from(guide)
      .where(and(eq(guide.slug, slug), eq(guide.status, 'published')))
  ).at(0)
  if (row === undefined) return null
  const blocks = await blocksOf(db, row.id)
  if (!blocks.some((block) => block.content !== null)) return null
  return { ...summaryOf(row), blocks }
}

/** The guides of the given ids, drafts too (the caller decides what a guest may see). */
export async function listGuidesByIds(
  db: GuidesDb,
  ids: readonly string[],
): Promise<readonly GuideSummary[]> {
  if (ids.length === 0) return []
  const rows = await db
    .select()
    .from(guide)
    .where(inArray(guide.id, [...ids]))
  return rows.map(summaryOf)
}

// ---------------------------------------------------------------------------------------------------------------
// Guide writes

function foreignKeyViolation(error: unknown): boolean {
  const cause =
    error instanceof Error && error.cause instanceof Error ? error.cause : error
  return (
    typeof cause === 'object' &&
    cause !== null &&
    'code' in cause &&
    cause.code === FOREIGN_KEY_VIOLATION
  )
}

async function freeSlug(
  db: GuidesDb,
  english: string,
  ownId: string,
): Promise<string> {
  // One slug picker at a time: two saves of the same title would both see the slug free and one would then fail on
  // the unique index. The lock lasts until the transaction ends; the wait is bounded.
  await lockNumberedXact(db, SLUG_LOCK_KEY)
  const base = slugFromTitle(english)
  const rows = await db
    .select({ id: guide.id, slug: guide.slug })
    .from(guide)
    .where(like(guide.slug, `${base}%`))
  const taken = new Set(
    rows.filter((row) => row.id !== ownId).map((row) => row.slug),
  )
  return uniqueSlug(base, taken)
}

/** The stored fields of a parsed input (titles without the spaces around them). */
function columnsOf(input: GuideInput): GuideFields {
  return {
    title: input.title,
    category: input.category,
    apartmentId: input.apartmentId,
    visibility: input.visibility,
    sortOrder: input.sortOrder,
  }
}

async function audit(
  tx: GuidesDb,
  guideId: string,
  entry:
    | { readonly action: 'guide_created' }
    | { readonly action: 'guide_published' }
    | { readonly action: 'guide_unpublished' }
    | { readonly action: 'guide_deleted' }
    | {
        readonly action: 'guide_changed'
        readonly fields: [GuideField, ...GuideField[]]
      },
): Promise<void> {
  const base = {
    actor: 'owner',
    subjectType: 'guide',
    subjectId: guideId,
  } as const
  if (entry.action === 'guide_changed') {
    await recordAudit(tx, {
      ...base,
      action: entry.action,
      details: { guideId, fields: entry.fields },
    })
    return
  }
  await recordAudit(tx, { ...base, action: entry.action, details: { guideId } })
}

/** Creates a draft guide. Its slug comes from the English title, numbered if another guide has it. */
export async function createGuide(
  db: GuidesDb,
  value: unknown,
  options: GuideSaveOptions = {},
): Promise<
  Result<{ readonly id: string; readonly slug: string }, SaveGuideError>
> {
  const parsed = parseGuideInput(value)
  if (!parsed.ok) return err({ kind: 'invalid', issues: parsed.error })
  const id = newId()
  try {
    const slug = await db.transaction(async (tx) => {
      await withLockTimeout(tx, options.lockWaitMs ?? LOCK_WAIT_MS)
      const free = await freeSlug(tx, parsed.value.title.en, id)
      await tx
        .insert(guide)
        .values({ id, slug: free, status: 'draft', ...columnsOf(parsed.value) })
      await audit(tx, id, { action: 'guide_created' })
      return free
    })
    return ok({ id, slug })
  } catch (error) {
    const refusal = saveRefusal(error)
    if (refusal === null) throw error
    return err(refusal)
  }
}

function changedFields(row: GuideRow, input: GuideInput): GuideField[] {
  const title = readTitle(row)
  const checks: ReadonlyArray<readonly [GuideField, boolean]> = [
    ['title', title.en !== input.title.en || title.bg !== input.title.bg],
    ['category', row.category !== input.category],
    ['apartment_id', row.apartmentId !== input.apartmentId],
    ['visibility', row.visibility !== input.visibility],
    ['sort_order', row.sortOrder !== input.sortOrder],
  ]
  return checks.filter(([, differs]) => differs).map(([field]) => field)
}

async function lockGuide(
  tx: GuidesDb,
  id: string,
): Promise<GuideRow | undefined> {
  return (
    await tx.select().from(guide).where(eq(guide.id, id)).for('update')
  ).at(0)
}

/**
 * Saves the guide's own fields. A new English title gives a new slug (guests reach guides from the home page, so the
 * old address only stops working). Nothing changed: no write and no audit row.
 */
export async function updateGuide(
  db: GuidesDb,
  id: string,
  value: unknown,
  options: GuideSaveOptions = {},
): Promise<Result<SavedGuide, SaveGuideError>> {
  const parsed = parseGuideInput(value)
  if (!parsed.ok) return err({ kind: 'invalid', issues: parsed.error })
  const input = parsed.value
  try {
    return await db.transaction(async (tx) => {
      // Bounds the guide's row lock as well as the slug picker's: a save behind a stuck one answers busy.
      await withLockTimeout(tx, options.lockWaitMs ?? LOCK_WAIT_MS)
      const row = await lockGuide(tx, id)
      if (row === undefined) return err(NOT_FOUND)
      const fields = changedFields(row, input)
      const [first, ...rest] = fields
      if (fields.length === 0)
        return ok({
          changed: false,
          slug: row.slug,
          updatedAt: row.updatedAt,
          fields: columnsOf(input),
        })
      if (isChangedSince(row, options.expectedUpdatedAt))
        return err({ kind: 'changed_elsewhere' } as const)
      if (
        fields.some(
          (field) =>
            field === 'category' ||
            field === 'apartment_id' ||
            field === 'visibility',
        )
      ) {
        const issue = arrivalScopeIssue(
          summaryOf(row),
          input,
          await blockRowsOf(tx, id),
        )
        if (issue) return err({ kind: 'invalid', issues: [issue] } as const)
      }
      const slug =
        readTitle(row).en === input.title.en
          ? row.slug
          : await freeSlug(tx, input.title.en, id)
      const [saved] = await tx
        .update(guide)
        .set({
          ...columnsOf(input),
          slug,
          // The version sent to a browser has millisecond precision. Advance it even for two writes in one tick.
          updatedAt: sql`greatest(clock_timestamp(), ${guide.updatedAt} + interval '1 millisecond')`,
        })
        .where(eq(guide.id, id))
        .returning({ updatedAt: guide.updatedAt })
      await audit(tx, id, { action: 'guide_changed', fields: [first, ...rest] })
      return ok({
        changed: true,
        slug,
        updatedAt: saved.updatedAt,
        fields: columnsOf(input),
      })
    })
  } catch (error) {
    const refusal = saveRefusal(error)
    if (refusal === null) throw error
    return err(refusal)
  }
}

/** Deletes a guide and its blocks; an access point that linked to it keeps working without the link. */
export async function deleteGuide(
  db: GuidesDb,
  id: string,
): Promise<Result<void, { readonly kind: 'not_found' }>> {
  return db.transaction(async (tx) => {
    const deleted = await tx
      .delete(guide)
      .where(eq(guide.id, id))
      .returning({ id: guide.id })
    if (deleted.length === 0) return err(NOT_FOUND)
    await audit(tx, id, { action: 'guide_deleted' })
    return ok(undefined)
  })
}

/** Publishes a guide; it needs at least one block a guest can see. Already published: nothing changes. */
export async function publishGuide(
  db: GuidesDb,
  id: string,
  now: Date,
): Promise<Result<{ readonly changed: boolean }, PublishError>> {
  return db.transaction(async (tx) => {
    const row = await lockGuide(tx, id)
    if (row === undefined) return err(NOT_FOUND)
    if (row.status === 'published') return ok({ changed: false })
    const blocks = await blocksOf(tx, id)
    if (!blocks.some((block) => block.content !== null))
      return err({ kind: 'no_blocks' } as const)
    // The version stays (an explicit value wins over $onUpdate): it guards the details form, and a publish does not
    // change what that form shows, so a details save open in another tab still goes through.
    await tx
      .update(guide)
      .set({
        status: 'published',
        publishedAt: now,
        updatedAt: sql`${guide.updatedAt}`,
      })
      .where(eq(guide.id, id))
    await audit(tx, id, { action: 'guide_published' })
    return ok({ changed: true })
  })
}

/** Takes a guide back to draft: guests stop seeing it at once. */
export async function unpublishGuide(
  db: GuidesDb,
  id: string,
): Promise<
  Result<{ readonly changed: boolean }, { readonly kind: 'not_found' }>
> {
  return db.transaction(async (tx) => {
    const row = await lockGuide(tx, id)
    if (row === undefined) return err(NOT_FOUND)
    if (row.status === 'draft') return ok({ changed: false })
    // Keeps the version, as a publish does.
    await tx
      .update(guide)
      .set({
        status: 'draft',
        publishedAt: null,
        updatedAt: sql`${guide.updatedAt}`,
      })
      .where(eq(guide.id, id))
    await audit(tx, id, { action: 'guide_unpublished' })
    return ok({ changed: true })
  })
}

// ---------------------------------------------------------------------------------------------------------------
// Block writes: each locks its guide first, so two edits of one guide never interleave.

async function blockRowsOf(
  tx: GuidesDb,
  guideId: string,
): Promise<readonly BlockRow[]> {
  return tx
    .select()
    .from(guideBlock)
    .where(eq(guideBlock.guideId, guideId))
    .orderBy(asc(guideBlock.sortOrder), asc(guideBlock.id))
}

// Ignore stale browser assertions about an upload. Its id must still be a live
// guide photo in this exact guide when the transaction writes the reference.
async function photoRefusal(
  tx: GuidesDb,
  guideId: string,
  rows: readonly BlockRow[],
  block: GuideBlockContent,
  replaceId?: string,
): Promise<SaveBlockError | null> {
  const ids = blockPhotoIds(block)
  if (!ids.length) return null
  const all = new Set(ids)
  for (const row of rows) {
    if (row.id === replaceId) continue
    for (const id of blockPhotoIds(readStoredBlock(row.type, row.content)))
      all.add(id)
  }
  if (all.size > MAX_GUIDE_PHOTOS) return { kind: 'too_many_photos' }
  return (await lockGuidePhotos(tx, guideId, ids))
    ? null
    : { kind: 'photo_unavailable' }
}

// Count references in raw JSON too. A temporarily unreadable block must never
// cause the retention job to discard an owner's image.
export async function referencedGuidePhotos(db: GuidesDb) {
  const rows = await db
    .select({
      ids: sql<unknown>`jsonb_path_query_array(${guideBlock.content}, '$.**.mediaId')`,
    })
    .from(guideBlock)
  return new Set(
    rows.flatMap(({ ids }) =>
      Array.isArray(ids)
        ? ids.filter((id): id is string => typeof id === 'string')
        : [],
    ),
  )
}

/** Adds a block at the end of the guide. */
export async function addBlock(
  db: GuidesDb,
  guideId: string,
  value: unknown,
): Promise<Result<{ readonly id: string }, SaveBlockError>> {
  const parsed = parseBlockInput(value)
  if (!parsed.ok) return err({ kind: 'invalid', issues: parsed.error })
  return db.transaction(async (tx) => {
    const parent = await lockGuide(tx, guideId)
    if (parent === undefined) return err(NOT_FOUND)
    const rows = await blockRowsOf(tx, guideId)
    if (rows.length >= MAX_BLOCKS_PER_GUIDE)
      return err({ kind: 'too_many_blocks' } as const)
    const problem =
      arrivalRefusal(summaryOf(parent), rows, parsed.value) ??
      (await photoRefusal(tx, guideId, rows, parsed.value))
    if (problem) return err(problem)
    const id = newId()
    await tx.insert(guideBlock).values({
      id,
      guideId,
      sortOrder: (rows.at(-1)?.sortOrder ?? -1) + 1,
      type: parsed.value.type,
      content: parsed.value.content,
    })
    await audit(tx, guideId, { action: 'guide_changed', fields: ['blocks'] })
    return ok({ id })
  })
}

/** Replaces a block's content (its type may change too). Nothing changed: no write and no audit row. */
export async function updateBlock(
  db: GuidesDb,
  guideId: string,
  blockId: string,
  value: unknown,
  options: { readonly expectedUpdatedAt?: Date } = {},
): Promise<Result<{ readonly changed: boolean }, SaveBlockError>> {
  const parsed = parseBlockInput(value)
  if (!parsed.ok) return err({ kind: 'invalid', issues: parsed.error })
  return db.transaction(async (tx) => {
    const parent = await lockGuide(tx, guideId)
    if (parent === undefined) return err(NOT_FOUND)
    const rows = await blockRowsOf(tx, guideId)
    const row = rows.find((b) => b.id === blockId)
    if (row === undefined) return err(NOT_FOUND)
    const same =
      row.type === parsed.value.type &&
      JSON.stringify(readStoredBlock(row.type, row.content)) ===
        JSON.stringify(parsed.value)
    if (same) return ok({ changed: false })
    if (isChangedSince(row, options.expectedUpdatedAt))
      return err({ kind: 'changed_elsewhere' } as const)
    const problem =
      arrivalRefusal(summaryOf(parent), rows, parsed.value, blockId) ??
      (await photoRefusal(tx, guideId, rows, parsed.value, blockId))
    if (problem) return err(problem)
    await tx
      .update(guideBlock)
      .set({
        type: parsed.value.type,
        content: parsed.value.content,
        updatedAt: sql`greatest(clock_timestamp(), ${guideBlock.updatedAt} + interval '1 millisecond')`,
      })
      .where(eq(guideBlock.id, blockId))
    await audit(tx, guideId, { action: 'guide_changed', fields: ['blocks'] })
    return ok({ changed: true })
  })
}

/** Deletes a block. A published guide keeps its last visible block (unpublish it first): it would show an empty page. */
export async function deleteBlock(
  db: GuidesDb,
  guideId: string,
  blockId: string,
): Promise<Result<void, DeleteBlockError>> {
  return db.transaction(async (tx) => {
    const row = await lockGuide(tx, guideId)
    if (row === undefined) return err(NOT_FOUND)
    if (row.status === 'published') {
      const rest = (await blocksOf(tx, guideId)).filter(
        (block) => block.id !== blockId,
      )
      if (!rest.some((block) => block.content !== null))
        return err({ kind: 'last_block' } as const)
    }
    const deleted = await tx
      .delete(guideBlock)
      .where(and(eq(guideBlock.id, blockId), eq(guideBlock.guideId, guideId)))
      .returning({ id: guideBlock.id })
    if (deleted.length === 0) return err(NOT_FOUND)
    await audit(tx, guideId, { action: 'guide_changed', fields: ['blocks'] })
    return ok(undefined)
  })
}

export type MoveDirection = 'up' | 'down'

/** Moves a block one place up or down. At the top (or bottom) already: nothing moves. Orders become 0, 1, 2… */
export async function moveBlock(
  db: GuidesDb,
  guideId: string,
  blockId: string,
  direction: MoveDirection,
): Promise<
  Result<{ readonly moved: boolean }, { readonly kind: 'not_found' }>
> {
  return db.transaction(async (tx) => {
    if ((await lockGuide(tx, guideId)) === undefined) return err(NOT_FOUND)
    const rows = await blockRowsOf(tx, guideId)
    const from = rows.findIndex((row) => row.id === blockId)
    if (from === -1) return err(NOT_FOUND)
    const to = direction === 'up' ? from - 1 : from + 1
    if (to < 0 || to >= rows.length) return ok({ moved: false })
    const order = rows.map((row, index) =>
      index === from ? rows[to] : index === to ? rows[from] : row,
    )
    // Only a row whose place changes is written, and it keeps its version: a block's version guards its form, and a
    // move does not change what that form shows, so an edit open in another tab still saves.
    for (const [index, row] of order.entries()) {
      if (row.sortOrder === index) continue
      await tx
        .update(guideBlock)
        .set({ sortOrder: index, updatedAt: sql`${guideBlock.updatedAt}` })
        .where(eq(guideBlock.id, row.id))
    }
    await audit(tx, guideId, { action: 'guide_changed', fields: ['blocks'] })
    return ok({ moved: true })
  })
}
