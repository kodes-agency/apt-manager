// Registration queries: the ЕСТИ rows of a stay as ExistingRegistration (snapshot included), applying a plan from
// planRegistrationRows, export batches (create, mark submitted, discard), corrections done in the portal, and the
// purge of `row_hash`. Rows are never edited after creation except for their status (data model, Registration).
// Every function takes the Drizzle client or a transaction first; multi-statement writes expect a transaction.
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  ne,
  or,
  sql,
} from 'drizzle-orm'
import type { AppDb } from '#/platform/db/client'
import { readEnum, readEnumOrNull } from '#/platform/db/read-enum'
import { newId } from '#/shared/ids'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { sofiaTimeOf, sofiaWallTime } from '#/shared/sofia-time'
import type { ExportBatch } from './model/batches'
import { isEstiRegistrationId } from './model/esti-registration-id'
import type { Voided } from './model/plan-lineage'
import type { PlannedRegistration, RegistrationPlan } from './model/plan-rows'
import type {
  ExistingRegistration,
  RegistrationVoidReason,
  RowSnapshot,
  SnapshotOverrides,
} from './model/types'
import {
  REGISTRATION_ACTIONS,
  REGISTRATION_STATUSES,
  REGISTRATION_VOID_REASONS,
} from './model/code-lists'
import { registration, registrationBatch } from './schema'

/** The Drizzle client or a transaction: the platform's AppDb (accepts getDb() and its transactions). */
export type RegistrationDb = AppDb

/** A stored row: what the planner needs (ExistingRegistration) plus the columns the ЕСТИ page shows. */
export interface RegistrationRecord extends ExistingRegistration {
  readonly stayId: string
  readonly batchId: string | null
  readonly exportedAt: Date | null
  readonly doneAt: Date | null
  readonly voidReason: RegistrationVoidReason | null
}

export interface RegistrationBatchRecord {
  readonly id: string
  readonly apartmentId: string
  readonly placeUin: string
  readonly rowCount: number
  readonly exportedAt: Date | null
  readonly submittedAt: Date | null
  readonly discardedAt: Date | null
}

/** The rows changed under the caller since it planned: re-plan (or re-list) and try again. Ids only. */
export interface RowsNotPending {
  readonly kind: 'rows_not_pending'
  readonly registrationIds: readonly string[]
}

export type BatchError =
  | { readonly kind: 'not_found' }
  | { readonly kind: 'already_submitted' }
  | { readonly kind: 'not_submitted' }
  | { readonly kind: 'discarded' }

export type EstiIdError =
  { readonly kind: 'not_found' } | { readonly kind: 'not_reported' }

export type DoneInPortalError =
  | { readonly kind: 'not_found' }
  | { readonly kind: 'not_a_pending_correction' }
  | { readonly kind: 'not_a_pending_registration' }

export interface NewExportBatch extends Pick<
  ExportBatch,
  'apartmentId' | 'placeUin' | 'registrationIds'
> {
  readonly at: Date
}

type RegistrationRow = typeof registration.$inferSelect
type BatchRow = typeof registrationBatch.$inferSelect

// Exported, submitted or done in the portal: ЕСТИ has (or is about to have) heard of the guest (decision 102).
const REPORTED_STATUSES = ['exported', 'submitted', 'done_in_portal'] as const

/** Which reported values were overrides: all three flags, or null on rows made before migration 0006. */
function overridesOf(row: RegistrationRow): SnapshotOverrides | null {
  const { priceOverridden, checkInOverridden, checkOutOverridden } = row
  if (
    priceOverridden === null ||
    checkInOverridden === null ||
    checkOutOverridden === null
  )
    return null
  return {
    price: priceOverridden,
    checkInTime: checkInOverridden,
    checkOutTime: checkOutOverridden,
  }
}

/**
 * All six snapshot columns, or null (rows made before the columns existed). Times read back in Sofia time.
 * `overrides` is null on rows made before the override flags existed (migration 0006).
 */
function snapshotOf(row: RegistrationRow): RowSnapshot | null {
  const { arrivalOn, departureOn, checkInAt, checkOutAt, room } = row
  const avgNightPrice = row.avgNightPrice
  if (
    arrivalOn === null ||
    departureOn === null ||
    checkInAt === null ||
    checkOutAt === null ||
    room === null ||
    avgNightPrice === null
  )
    return null
  return {
    arrivalOn,
    departureOn,
    checkInTime: sofiaTimeOf(checkInAt),
    checkOutTime: sofiaTimeOf(checkOutAt),
    room,
    avgNightPrice,
    overrides: overridesOf(row),
  }
}

function toRecord(row: RegistrationRow): RegistrationRecord {
  return {
    id: row.id,
    stayId: row.stayId,
    guestId: row.guestId,
    apartmentId: row.apartmentId,
    placeUin: row.placeUin,
    registerUin: row.registerUin,
    estiRegistrationId: row.estiRegistrationId,
    action: readEnum(REGISTRATION_ACTIONS, row.action, 'registration.action'),
    status: readEnum(REGISTRATION_STATUSES, row.status, 'registration.status'),
    rowHash: row.rowHash,
    snapshot: snapshotOf(row),
    createdAt: row.createdAt,
    batchId: row.batchId,
    exportedAt: row.exportedAt,
    doneAt: row.doneAt,
    voidReason: readEnumOrNull(
      REGISTRATION_VOID_REASONS,
      row.voidReason,
      'registration.void_reason',
    ),
  }
}

function toBatch(row: BatchRow): RegistrationBatchRecord {
  return {
    id: row.id,
    apartmentId: row.apartmentId,
    placeUin: row.placeUin,
    rowCount: row.rowCount,
    exportedAt: row.exportedAt,
    submittedAt: row.submittedAt,
    discardedAt: row.discardedAt,
  }
}

/** Oldest first; ties broken by id (time-ordered), so rows added by one plan keep the plan's order. */
const ROW_ORDER = [asc(registration.createdAt), asc(registration.id)] as const

/** Every row of the stay, any status: the `existingRows` of planRegistrationRows. */
export async function listStayRegistrations(
  db: RegistrationDb,
  stayId: string,
): Promise<readonly RegistrationRecord[]> {
  const rows = await db
    .select()
    .from(registration)
    .where(eq(registration.stayId, stayId))
    .orderBy(...ROW_ORDER)
  return rows.map(toRecord)
}

/** Pending rows (the ЕСТИ page and the export), optionally for one apartment. */
export async function listPendingRegistrations(
  db: RegistrationDb,
  filter: { readonly apartmentId?: string } = {},
): Promise<readonly RegistrationRecord[]> {
  const rows = await db
    .select()
    .from(registration)
    .where(
      and(
        eq(registration.status, 'pending'),
        filter.apartmentId === undefined
          ? undefined
          : eq(registration.apartmentId, filter.apartmentId),
      ),
    )
    .orderBy(...ROW_ORDER)
  return rows.map(toRecord)
}

/** Batches not yet submitted or discarded (waiting for the owner to upload and mark them), oldest first. */
export async function listOpenBatches(
  db: RegistrationDb,
): Promise<readonly RegistrationBatchRecord[]> {
  const rows = await db
    .select()
    .from(registrationBatch)
    .where(
      and(
        isNull(registrationBatch.submittedAt),
        isNull(registrationBatch.discardedAt),
      ),
    )
    .orderBy(asc(registrationBatch.createdAt), asc(registrationBatch.id))
  return rows.map(toBatch)
}

/** The most recent finished batches (submitted or discarded), newest first: the batch history. */
export async function listBatchHistory(
  db: RegistrationDb,
  limit: number,
): Promise<readonly RegistrationBatchRecord[]> {
  const rows = await db
    .select()
    .from(registrationBatch)
    .where(
      or(
        isNotNull(registrationBatch.submittedAt),
        isNotNull(registrationBatch.discardedAt),
      ),
    )
    .orderBy(desc(registrationBatch.createdAt), desc(registrationBatch.id))
    .limit(Math.max(1, limit))
  return rows.map(toBatch)
}

/** Locks the rows and returns the asked ids that are missing or not pending (in the order asked). */
async function notPending(
  db: RegistrationDb,
  ids: readonly string[],
  scope?: { readonly apartmentId: string; readonly placeUin: string },
): Promise<readonly string[]> {
  if (ids.length === 0) return []
  const rows = await db
    .select({ id: registration.id })
    .from(registration)
    .where(
      and(
        inArray(registration.id, [...ids]),
        eq(registration.status, 'pending'),
        scope && eq(registration.apartmentId, scope.apartmentId),
        scope && eq(registration.placeUin, scope.placeUin),
      ),
    )
    .for('update')
  const found = new Set(rows.map((row) => row.id))
  return ids.filter((id) => !found.has(id))
}

function snapshotColumns(
  snapshot: RowSnapshot | null,
): Partial<typeof registration.$inferInsert> {
  if (snapshot === null) return {}
  return {
    arrivalOn: snapshot.arrivalOn,
    departureOn: snapshot.departureOn,
    checkInAt: sofiaWallTime(snapshot.arrivalOn, snapshot.checkInTime),
    checkOutAt: sofiaWallTime(snapshot.departureOn, snapshot.checkOutTime),
    room: snapshot.room,
    avgNightPrice: snapshot.avgNightPrice,
    priceOverridden: snapshot.overrides?.price ?? null,
    checkInOverridden: snapshot.overrides?.checkInTime ?? null,
    checkOutOverridden: snapshot.overrides?.checkOutTime ?? null,
  }
}

function insertValues(
  row: PlannedRegistration,
): typeof registration.$inferInsert {
  return {
    id: row.id,
    stayId: row.stayId,
    guestId: row.guestId,
    apartmentId: row.apartmentId,
    placeUin: row.placeUin,
    registerUin: row.registerUin,
    action: row.action,
    status: 'pending',
    rowHash: row.rowHash,
    ...snapshotColumns(row.snapshot),
  }
}

async function voidRows(
  db: RegistrationDb,
  toVoid: readonly Voided[],
): Promise<void> {
  for (const reason of REGISTRATION_VOID_REASONS) {
    const ids = toVoid.filter((v) => v.reason === reason).map((v) => v.id)
    if (ids.length === 0) continue
    await db
      .update(registration)
      .set({ status: 'void', voidReason: reason })
      .where(
        and(inArray(registration.id, ids), eq(registration.status, 'pending')),
      )
  }
}

/**
 * Writes a plan: voids its rows (only pending rows can be voided) and inserts the new ones with their snapshot.
 * Run it in the transaction that read the rows. If a row to void is no longer pending (exported meanwhile), nothing
 * is written and the ids come back: re-plan from fresh rows.
 */
export async function applyRegistrationPlan(
  db: RegistrationDb,
  plan: Pick<RegistrationPlan, 'toAdd' | 'toVoid'>,
): Promise<Result<{ added: number; voided: number }, RowsNotPending>> {
  const stale = await notPending(
    db,
    plan.toVoid.map((v) => v.id),
  )
  if (stale.length > 0)
    return err({ kind: 'rows_not_pending', registrationIds: stale })
  await voidRows(db, plan.toVoid)
  if (plan.toAdd.length > 0)
    await db.insert(registration).values(plan.toAdd.map(insertValues))
  return ok({ added: plan.toAdd.length, voided: plan.toVoid.length })
}

/**
 * One exported file: the batch row (exported now) and its rows marked exported. Every row must be pending at the
 * batch's apartment and place, otherwise nothing is written. Run it in one transaction with the audit entry.
 */
export async function createExportBatch(
  db: RegistrationDb,
  input: NewExportBatch,
): Promise<Result<RegistrationBatchRecord, RowsNotPending>> {
  const ids = [...new Set(input.registrationIds)]
  if (ids.length === 0) throw new Error('createExportBatch: no rows')
  const stale = await notPending(db, ids, input)
  if (stale.length > 0)
    return err({ kind: 'rows_not_pending', registrationIds: stale })
  const batch = (
    await db
      .insert(registrationBatch)
      .values({
        id: newId(),
        apartmentId: input.apartmentId,
        placeUin: input.placeUin,
        rowCount: ids.length,
        exportedAt: input.at,
      })
      .returning()
  ).at(0)
  if (!batch) throw new Error('createExportBatch: no batch row returned')
  await db
    .update(registration)
    .set({
      status: 'exported',
      batchId: batch.id,
      exportedAt: input.at,
    })
    .where(inArray(registration.id, ids))
  return ok(toBatch(batch))
}

async function lockBatch(
  db: RegistrationDb,
  batchId: string,
  expected: 'open' | 'submitted' = 'open',
): Promise<Result<BatchRow, BatchError>> {
  const batch = (
    await db
      .select()
      .from(registrationBatch)
      .where(eq(registrationBatch.id, batchId))
      .for('update')
  ).at(0)
  if (!batch) return err({ kind: 'not_found' })
  if (batch.submittedAt !== null && expected === 'open')
    return err({ kind: 'already_submitted' })
  if (batch.discardedAt !== null) return err({ kind: 'discarded' })
  if (batch.submittedAt === null && expected === 'submitted')
    return err({ kind: 'not_submitted' })
  return ok(batch)
}

/** "Mark submitted": the owner uploaded the file in the ЕСТИ portal. Its exported rows become submitted. */
export async function markBatchSubmitted(
  db: RegistrationDb,
  batchId: string,
  at: Date,
): Promise<Result<RegistrationBatchRecord, BatchError>> {
  const open = await lockBatch(db, batchId)
  if (!open.ok) return open
  await db
    .update(registration)
    .set({ status: 'submitted' })
    .where(
      and(
        eq(registration.batchId, batchId),
        eq(registration.status, 'exported'),
      ),
    )
  return ok(await setBatchTime(db, batchId, { submittedAt: at }))
}

// Undo only the local acknowledgement. Keep the original file's membership and export timestamp.
export async function reopenSubmittedBatch(
  db: RegistrationDb,
  batchId: string,
): Promise<Result<RegistrationBatchRecord, BatchError>> {
  const batch = await lockBatch(db, batchId, 'submitted')
  if (!batch.ok) return batch
  await db
    .update(registration)
    .set({ status: 'exported' })
    .where(
      and(
        eq(registration.batchId, batchId),
        eq(registration.status, 'submitted'),
      ),
    )
  return ok(await setBatchTime(db, batchId, { submittedAt: null }))
}

/** "Discard batch": the file was not uploaded. Its rows go back to pending, without the batch. */
export async function discardBatch(
  db: RegistrationDb,
  batchId: string,
  at: Date,
): Promise<Result<RegistrationBatchRecord, BatchError>> {
  const open = await lockBatch(db, batchId)
  if (!open.ok) return open
  await db
    .update(registration)
    .set({
      status: 'pending',
      batchId: null,
      exportedAt: null,
    })
    .where(
      and(
        eq(registration.batchId, batchId),
        eq(registration.status, 'exported'),
      ),
    )
  return ok(await setBatchTime(db, batchId, { discardedAt: at }))
}

async function setBatchTime(
  db: RegistrationDb,
  batchId: string,
  values: { readonly submittedAt?: Date | null; readonly discardedAt?: Date },
): Promise<RegistrationBatchRecord> {
  const batch = (
    await db
      .update(registrationBatch)
      .set(values)
      .where(eq(registrationBatch.id, batchId))
      .returning()
  ).at(0)
  if (!batch) throw new Error('registration batch vanished while locked')
  return toBatch(batch)
}

/** A manual entry or correction. Require the exact kind the owner confirmed on the page. */
export async function markDoneInPortal(
  db: RegistrationDb,
  registrationId: string,
  at: Date,
  target: 'new' | 'correction' = 'correction',
): Promise<Result<void, DoneInPortalError>> {
  const updated = await db
    .update(registration)
    .set({ status: 'done_in_portal', doneAt: at })
    .where(
      and(
        eq(registration.id, registrationId),
        eq(registration.status, 'pending'),
        target === 'new'
          ? eq(registration.action, 'NEW')
          : ne(registration.action, 'NEW'),
      ),
    )
    .returning({ id: registration.id })
  if (updated.length > 0) return ok(undefined)
  const exists = (
    await db
      .select({ id: registration.id })
      .from(registration)
      .where(eq(registration.id, registrationId))
  ).at(0)
  return err(
    exists
      ? {
          kind:
            target === 'new'
              ? 'not_a_pending_registration'
              : 'not_a_pending_correction',
        }
      : { kind: 'not_found' },
  )
}

/** Whether anything of the stay reached ЕСТИ (exported, submitted or done in the portal): decision 102 purge rule. */
export async function hasReportedRegistrations(
  db: RegistrationDb,
  stayId: string,
): Promise<boolean> {
  const row = (
    await db
      .select({ one: sql<number>`1` })
      .from(registration)
      .where(
        and(
          eq(registration.stayId, stayId),
          inArray(registration.status, [...REPORTED_STATUSES]),
        ),
      )
      .limit(1)
  ).at(0)
  return row !== undefined
}

/** The ids of the stay's guests that any registration row refers to (such a guest row cannot be deleted). */
export async function registeredGuestIds(
  db: RegistrationDb,
  stayId: string,
): Promise<readonly string[]> {
  const rows = await db
    .selectDistinct({ guestId: registration.guestId })
    .from(registration)
    .where(eq(registration.stayId, stayId))
  return rows.map((r) => r.guestId)
}

/**
 * The retention purge: clears `row_hash` (an HMAC of personal data) and `esti_registration_id` (the portal's id for
 * the guest's registration, which ЕСТИ can resolve to the person) on the stay's rows. Returns the rows changed.
 */
export async function purgeRowHashes(
  db: RegistrationDb,
  stayId: string,
): Promise<number> {
  const rows = await db
    .update(registration)
    .set({ rowHash: null, estiRegistrationId: null })
    .where(
      and(
        eq(registration.stayId, stayId),
        or(
          isNotNull(registration.rowHash),
          isNotNull(registration.estiRegistrationId),
        ),
      ),
    )
    .returning({ id: registration.id })
  return rows.length
}

/**
 * The purge's last sweep: clears `row_hash` and `esti_registration_id` on every row of a purged stay that still holds
 * either. A row inserted while a stay was being purged (the ЕСТИ plan replacing a row it voided) is not seen by that
 * stay's `purgeRowHashes`, and the purge does not come back to a purged stay. Returns the rows changed.
 */
export async function clearRowHashesOfPurgedStays(
  db: RegistrationDb,
): Promise<number> {
  const rows = await db
    .update(registration)
    .set({ rowHash: null, estiRegistrationId: null })
    .where(
      and(
        or(
          isNotNull(registration.rowHash),
          isNotNull(registration.estiRegistrationId),
        ),
        sql`exists (select 1 from stay s where s.id = ${registration.stayId} and s.purged_at is not null)`,
      ),
    )
    .returning({ id: registration.id })
  return rows.length
}

/** The rows of these batches (the batch view on the ЕСТИ page), oldest first. A discarded batch has none. */
export async function listBatchRegistrations(
  db: RegistrationDb,
  batchIds: readonly string[],
): Promise<readonly RegistrationRecord[]> {
  if (batchIds.length === 0) return []
  const rows = await db
    .select()
    .from(registration)
    .where(inArray(registration.batchId, [...new Set(batchIds)]))
    .orderBy(...ROW_ORDER)
  return rows.map(toRecord)
}

/** The stay a registration row belongs to, or null when there is no such row. */
export async function registrationStayId(
  db: RegistrationDb,
  registrationId: string,
): Promise<string | null> {
  const row = (
    await db
      .select({ stayId: registration.stayId })
      .from(registration)
      .where(eq(registration.id, registrationId))
  ).at(0)
  return row?.stayId ?? null
}

/**
 * Stores the id the ЕСТИ portal shows for a reported row (exported, submitted or done in the portal), or clears it
 * with null. The value must already be checked (`parseEstiRegistrationId`); anything else throws.
 */
export async function setEstiRegistrationId(
  db: RegistrationDb,
  registrationId: string,
  value: string | null,
): Promise<Result<{ readonly stayId: string }, EstiIdError>> {
  if (value !== null && !isEstiRegistrationId(value))
    throw new Error('setEstiRegistrationId: not an ЕСТИ id')
  const updated = (
    await db
      .update(registration)
      .set({ estiRegistrationId: value })
      .where(
        and(
          eq(registration.id, registrationId),
          inArray(registration.status, [...REPORTED_STATUSES]),
        ),
      )
      .returning({ stayId: registration.stayId })
  ).at(0)
  if (updated) return ok({ stayId: updated.stayId })
  const exists = (
    await db
      .select({ id: registration.id })
      .from(registration)
      .where(eq(registration.id, registrationId))
  ).at(0)
  return err(exists ? { kind: 'not_reported' } : { kind: 'not_found' })
}
