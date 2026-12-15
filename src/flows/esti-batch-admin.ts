// The owner's ЕСТИ batch actions (architecture 7.4 steps 4 and 6): "Mark submitted" after the upload in the portal,
// "Discard batch" when the file was not uploaded (its rows go back to pending, nothing lost), the corrections-due
// list (UPD and DEL rows kept out of the CSV while `esti.corrections_in_csv` is off) and "Done in portal" for one
// correction. Each action writes its audit entry in the same transaction; all take the registration lock.
import {
  lastApartmentFieldChangeAt,
  recordAudit,
} from '#/modules/audit/index.server'
import {
  discardBatch,
  listPendingRegistrations,
  listStayRegistrations,
  markBatchSubmitted,
  markDoneInPortal,
  reopenSubmittedBatch,
  registrationStayId,
  setEstiRegistrationId,
} from '#/modules/registration/index.server'
import { getStayRecord } from '#/modules/stays/index.server'
import { parseEstiRegistrationId } from '#/modules/registration'
import type {
  BatchError,
  DoneInPortalError,
  EstiIdError,
  RegistrationBatchRecord,
  RegistrationRecord,
} from '#/modules/registration/index.server'
import type { RegistrationAction, RowSnapshot } from '#/modules/registration'
import type { FieldCipher } from '#/platform/crypto/field-encryption'
import type { AppDb } from '#/platform/db/client'
import { isLockTimeout, withLockTimeout } from '#/platform/db/lock-timeout'
import { logInfo } from '#/platform/log'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import {
  busyOnRegistrationLock,
  loadPlanApartments,
  lockRegistrations,
  registrationWindow,
  settleStay,
  settleStays,
  stayIdsToPlan,
} from './plan-registrations'
import { isRowDueForExport } from './esti-due-rule'
import { sofiaDateOf } from '#/shared/sofia-time'
import { lockStayCheckIn } from './check-in-support'
import type { EstiGuestReview } from './esti-guest-coverage'
import type {
  RegistrationPlanDeps,
  RegistrationsBusy,
  SettledGuest,
} from './plan-registrations'

export interface BatchActionDeps {
  readonly db: AppDb
  readonly now: () => Date
  /** How long to wait for the registration lock (default LOCK_WAIT_MS, 5 s); then the answer is `busy`. */
  readonly lockWaitMs?: number
}

/** A batch action's refusal: the batch's own, or busy. */
export type BatchActionError = BatchError | RegistrationsBusy

export interface BatchActionInput {
  readonly batchId: string
}

const BATCH_ACTIONS = {
  esti_batch_marked_submitted: markBatchSubmitted,
  esti_batch_discarded: discardBatch,
  esti_batch_reopened: reopenSubmittedBatch,
}
type BatchAction = keyof typeof BATCH_ACTIONS

async function batchAction(
  input: BatchActionInput,
  deps: BatchActionDeps,
  action: BatchAction,
): Promise<Result<RegistrationBatchRecord, BatchActionError>> {
  const at = deps.now()
  const result = await busyOnRegistrationLock(action, () =>
    deps.db.transaction(async (tx) => {
      await lockRegistrations(tx, deps.lockWaitMs)
      const done = await BATCH_ACTIONS[action](tx, input.batchId, at)
      if (!done.ok) return done
      await recordAudit(tx, {
        actor: 'owner',
        action,
        subjectType: 'esti_batch',
        subjectId: done.value.id,
        details: { batchId: done.value.id, rowCount: done.value.rowCount },
      })
      return done
    }),
  )
  logInfo(result.ok ? action : `${action}_refused`, {
    batchId: input.batchId,
    ...(result.ok
      ? { rowCount: result.value.rowCount }
      : { kind: result.error.kind }),
  })
  return result
}

/** "Mark submitted": the owner uploaded the file in the ЕСТИ portal. */
export function markEstiBatchSubmitted(
  input: BatchActionInput,
  deps: BatchActionDeps,
): Promise<Result<RegistrationBatchRecord, BatchActionError>> {
  return batchAction(input, deps, 'esti_batch_marked_submitted')
}

export function undoEstiBatchSubmission(
  input: BatchActionInput,
  deps: BatchActionDeps,
) {
  return batchAction(input, deps, 'esti_batch_reopened')
}

/** "Discard batch": the file was not uploaded; its rows go back to pending and the next export carries them. */
export function discardEstiBatch(
  input: BatchActionInput,
  deps: BatchActionDeps,
): Promise<Result<RegistrationBatchRecord, BatchActionError>> {
  return batchAction(input, deps, 'esti_batch_discarded')
}

export interface CorrectionsDueDeps extends RegistrationPlanDeps {
  /** `esti.corrections_in_csv`: when on, corrections go in the CSV and the list is empty. */
  readonly correctionsInCsv: boolean
}

/**
 * What a UPD changed, by name only: a snapshot value, the apartment's floor (no snapshot holds it; it is read live,
 * open question 18), or the guest's ID data (also in no snapshot).
 */
export type CorrectionField =
  | 'arrival_on'
  | 'departure_on'
  | 'check_in_time'
  | 'check_out_time'
  | 'room'
  | 'avg_night_price'
  | 'floor'
  | 'guest_details'

const SNAPSHOT_FIELDS: readonly (readonly [
  Exclude<CorrectionField, 'floor' | 'guest_details'>,
  keyof Omit<RowSnapshot, 'overrides'>,
])[] = [
  ['arrival_on', 'arrivalOn'],
  ['departure_on', 'departureOn'],
  ['check_in_time', 'checkInTime'],
  ['check_out_time', 'checkOutTime'],
  ['room', 'room'],
  ['avg_night_price', 'avgNightPrice'],
]

/** One correction the owner makes by hand in the portal. No personal value: the page looks the guest up itself. */
export interface CorrectionDueItem {
  readonly registrationId: string
  readonly stayId: string
  readonly guestId: string
  readonly apartmentId: string
  /** The place the entry was reported at. */
  readonly placeUin: string
  readonly action: RegistrationAction
  readonly registerUin: string
  /** The id ЕСТИ shows for this entry, as the owner stored it on any of the entry's rows; null when none. */
  readonly estiRegistrationId: string | null
  /** What the row reports (UPD: the new values; DEL: what the portal has). */
  readonly snapshot: RowSnapshot | null
  /** UPD: what changed since the entry was last reported (names only); DEL, or nothing to compare with: empty. */
  readonly changedFields: readonly CorrectionField[]
}

const REPORTED: readonly RegistrationRecord['status'][] = [
  'exported',
  'submitted',
  'done_in_portal',
]

/** The entry's rows (same stay and register uin), oldest first. */
const entryRowsOf = (
  row: RegistrationRecord,
  stayRows: readonly RegistrationRecord[],
): readonly RegistrationRecord[] =>
  stayRows.filter((r) => r.registerUin === row.registerUin)

/**
 * The names of what changed since the entry was last reported. When no snapshot value differs, the row changed for a
 * reason no snapshot shows: the floor when the owner changed it after the report (the audit log says so, by field
 * name), else the guest's ID data.
 */
function changedFieldsOf(
  row: RegistrationRecord,
  entry: readonly RegistrationRecord[],
  floorChangedAt: Date | null,
): readonly CorrectionField[] {
  if (row.action !== 'UPD' || row.snapshot === null) return []
  const reported = entry
    .filter((r) => r.id !== row.id && REPORTED.includes(r.status))
    .filter((r) => r.createdAt.getTime() <= row.createdAt.getTime())
    .at(-1)
  const before = reported?.snapshot
  if (reported === undefined || before === undefined || before === null)
    return []
  const now = row.snapshot
  const changed = SNAPSHOT_FIELDS.filter(([, key]) => before[key] !== now[key])
  if (changed.length > 0) return changed.map(([field]) => field)
  const reportedAt = reported.exportedAt ?? reported.createdAt
  return floorChangedAt !== null &&
    floorChangedAt.getTime() > reportedAt.getTime()
    ? ['floor']
    : ['guest_details']
}

function correctionOf(
  row: RegistrationRecord,
  stayRows: readonly RegistrationRecord[],
  floorChangedAt: Date | null,
): CorrectionDueItem {
  const entry = entryRowsOf(row, stayRows)
  const storedId =
    row.estiRegistrationId ??
    entry
      .map((r) => r.estiRegistrationId)
      .filter((value) => value !== null)
      .at(-1) ??
    null
  return {
    registrationId: row.id,
    stayId: row.stayId,
    guestId: row.guestId,
    apartmentId: row.apartmentId,
    placeUin: row.placeUin,
    action: row.action,
    registerUin: row.registerUin,
    estiRegistrationId: storedId,
    snapshot: row.snapshot,
    changedFields: changedFieldsOf(row, entry, floorChangedAt),
  }
}

/** Plans every stay that could have rows, inside a transaction that holds lockRegistrations. */
async function planAll(
  tx: AppDb,
  deps: RegistrationPlanDeps,
): Promise<{
  readonly reviews: readonly EstiGuestReview[]
  readonly guests: readonly SettledGuest[]
  readonly exportableIds: readonly string[]
  readonly pending: readonly RegistrationRecord[]
}> {
  const ids = await stayIdsToPlan(
    tx,
    deps.cipher,
    registrationWindow(deps.now()),
  )
  if (!ids.ok) throw new Error('The registration window is invalid')
  const settled = await settleStays(tx, deps, ids.value)
  return {
    reviews: settled.flatMap((s) => s.review ?? []),
    guests: settled.flatMap((s) => s.guests),
    exportableIds: settled.flatMap((s) =>
      s.exportable.map((row) => row.registrationId),
    ),
    pending: await listPendingRegistrations(tx),
  }
}

async function correctionsOf(
  tx: AppDb,
  pending: readonly RegistrationRecord[],
  exportable: ReadonlySet<string>,
): Promise<readonly CorrectionDueItem[]> {
  const due = pending.filter(
    (row) => row.action !== 'NEW' && exportable.has(row.id),
  )
  const stayIds = [...new Set(due.map((row) => row.stayId))]
  const rowsByStay = new Map(
    await Promise.all(
      stayIds.map(
        async (stayId) =>
          [stayId, await listStayRegistrations(tx, stayId)] as const,
      ),
    ),
  )
  const apartmentIds = [...new Set(due.map((row) => row.apartmentId))]
  const floorChanges = new Map(
    await Promise.all(
      apartmentIds.map(
        async (apartmentId) =>
          [
            apartmentId,
            await lastApartmentFieldChangeAt(tx, apartmentId, 'floor'),
          ] as const,
      ),
    ),
  )
  return due.map((row) =>
    correctionOf(
      row,
      rowsByStay.get(row.stayId) ?? [],
      floorChanges.get(row.apartmentId) ?? null,
    ),
  )
}

/**
 * The corrections due, after planning every stay that could have rows (so the list never shows a correction that
 * is already out of date). Only UPD and DEL rows the settled plan calls exportable.
 */
export async function listCorrectionsDue(
  deps: CorrectionsDueDeps,
): Promise<readonly CorrectionDueItem[]> {
  if (deps.correctionsInCsv) return []
  return deps.db.transaction(async (tx) => {
    await lockRegistrations(tx)
    const { exportableIds, pending } = await planAll(tx, deps)
    return correctionsOf(tx, pending, new Set(exportableIds))
  })
}

export interface EstiPagePlan {
  readonly reviews: readonly EstiGuestReview[]
  readonly guests: readonly SettledGuest[]
  /** Pending rows the settled plan calls exportable (the export takes them, NEW ones from their arrival day). */
  readonly exportableIds: readonly string[]
  /** Every pending row after the plan. */
  readonly pending: readonly RegistrationRecord[]
  /** Empty while `esti.corrections_in_csv` is on: the CSV carries them. */
  readonly corrections: readonly CorrectionDueItem[]
}

export interface EstiPagePlanDeps extends CorrectionsDueDeps {
  /** How long to wait for the registration lock (default LOCK_WAIT_MS, 5 s). */
  readonly lockWaitMs?: number
}

/**
 * The ЕСТИ page's plan: always plans, whatever `esti.corrections_in_csv`, so the waiting
 * counts say what today's data says. Waits at most 5 s for the registration lock, then answers `busy`.
 */
export async function planEstiPage(
  deps: EstiPagePlanDeps,
): Promise<Result<EstiPagePlan, 'busy'>> {
  try {
    const plan = await deps.db.transaction(async (tx) => {
      await withLockTimeout(tx, deps.lockWaitMs)
      await lockRegistrations(tx)
      const { exportableIds, pending, guests, reviews } = await planAll(
        tx,
        deps,
      )
      const corrections = deps.correctionsInCsv
        ? []
        : await correctionsOf(tx, pending, new Set(exportableIds))
      return { exportableIds, pending, corrections, guests, reviews }
    })
    return ok(plan)
  } catch (error) {
    if (!isLockTimeout(error)) throw error
    logInfo('esti_page_plan_busy', {})
    return err('busy')
  }
}

export interface EstiIdInput {
  readonly registrationId: string
  /** As the owner typed it: trimmed and checked here; empty clears the stored id. */
  readonly value: string
}

export type EstiIdSetError =
  | EstiIdError
  | RegistrationsBusy
  | { readonly kind: 'invalid' }
  /** The stay's personal data was purged: the purge cleared the id and never comes back to the stay. */
  | { readonly kind: 'stay_purged' }

export interface EstiIdDeps extends BatchActionDeps {
  readonly cipher: FieldCipher
}

/**
 * A row of a purged stay keeps no ЕСТИ id (the portal can resolve it to the person). The stay's check-in lock is
 * taken first, the one the nightly purge and the owner's erase take before they write anything, so a purge running
 * now either finishes first (and this sees it) or waits for this write and then clears it. The stay row itself is
 * not locked: the erase writes the registration rows before the stay row, and a lock on the stay row taken here
 * before the registration row would meet it in the opposite order. The wait is bounded by the registration lock's
 * timeout, and a timeout answers `busy`.
 */
async function isStayOfRowPurged(
  tx: AppDb,
  cipher: FieldCipher,
  registrationId: string,
): Promise<boolean> {
  const stayId = await registrationStayId(tx, registrationId)
  if (stayId === null) return false
  await lockStayCheckIn(tx, stayId)
  const stay = await getStayRecord(tx, cipher, stayId, { decryptName: false })
  return stay?.purgedAt != null
}

/**
 * Stores the id ЕСТИ shows for a reported row (architecture 7.4 step 6), with its audit row (never the id itself) in
 * one transaction under the registration lock. Refused on a purged stay.
 */
export async function setEstiRegistrationIdByOwner(
  input: EstiIdInput,
  deps: EstiIdDeps,
): Promise<Result<void, EstiIdSetError>> {
  const parsed = parseEstiRegistrationId(input.value)
  if (!parsed.ok) return err({ kind: 'invalid' })
  const result = await busyOnRegistrationLock('esti_registration_id_set', () =>
    deps.db.transaction(async (tx): Promise<Result<void, EstiIdSetError>> => {
      await lockRegistrations(tx, deps.lockWaitMs)
      if (await isStayOfRowPurged(tx, deps.cipher, input.registrationId))
        return err({ kind: 'stay_purged' })
      const set = await setEstiRegistrationId(
        tx,
        input.registrationId,
        parsed.value,
      )
      if (!set.ok) return set
      await recordAudit(tx, {
        actor: 'owner',
        action: 'esti_registration_id_set',
        subjectType: 'registration',
        subjectId: input.registrationId,
        details: {},
      })
      return ok(undefined)
    }),
  )
  logInfo(
    result.ok ? 'esti_registration_id_set' : 'esti_registration_id_refused',
    {
      registrationId: input.registrationId,
      ...(result.ok ? {} : { kind: result.error.kind }),
    },
  )
  return result
}

export interface CorrectionDoneInput {
  readonly stayId: string
  readonly registrationId: string
}

export type CorrectionDoneError =
  | DoneInPortalError
  | RegistrationsBusy
  /** The stay changed since the list was shown: this correction was replaced. Reload the list. */
  | { readonly kind: 'out_of_date' }

/**
 * A manual entry or correction must still match the exact pending row the owner saw. Plan under the lock
 * so a stale click cannot mark a replacement row done. Keep the updated plan if the row has changed.
 */
async function portalActionInTransaction(
  tx: AppDb,
  input: CorrectionDoneInput,
  deps: CorrectionDoneDeps,
  target: 'new' | 'correction',
): Promise<Result<void, CorrectionDoneError>> {
  await lockRegistrations(tx, deps.lockWaitMs)
  await lockStayCheckIn(tx, input.stayId)
  const rows = await listStayRegistrations(tx, input.stayId)
  const row = rows.find((r) => r.id === input.registrationId)
  if (row === undefined) return err({ kind: 'not_found' })
  const at = deps.now()
  if (row.status !== 'pending' || (row.action === 'NEW') !== (target === 'new'))
    return err({
      kind:
        target === 'new'
          ? 'not_a_pending_registration'
          : 'not_a_pending_correction',
    })
  if (!isRowDueForExport(row, sofiaDateOf(at)))
    return err({ kind: 'out_of_date' })
  const settled = await settleStay(
    tx,
    deps,
    input.stayId,
    await loadPlanApartments(tx),
  )
  const current = settled?.exportable.some(
    (r) => r.registrationId === input.registrationId,
  )
  if (current !== true) return err({ kind: 'out_of_date' })
  const done = await markDoneInPortal(tx, input.registrationId, at, target)
  if (!done.ok) return done
  await recordAudit(tx, {
    actor: 'owner',
    action:
      target === 'new' ? 'esti_registered_by_hand' : 'esti_correction_done',
    subjectType: 'registration',
    subjectId: input.registrationId,
    details: { stayId: input.stayId },
  })
  return ok(undefined)
}

export interface CorrectionDoneDeps extends RegistrationPlanDeps {
  /** How long to wait for the registration lock (default LOCK_WAIT_MS, 5 s); then the answer is `busy`. */
  readonly lockWaitMs?: number
}

export function markCorrectionDone(
  input: CorrectionDoneInput,
  deps: CorrectionDoneDeps,
) {
  return markInPortal(input, deps, 'correction')
}

export function markRegisteredByHand(
  input: CorrectionDoneInput,
  deps: CorrectionDoneDeps,
) {
  return markInPortal(input, deps, 'new')
}

async function markInPortal(
  input: CorrectionDoneInput,
  deps: CorrectionDoneDeps,
  target: 'new' | 'correction',
): Promise<Result<void, CorrectionDoneError>> {
  const action =
    target === 'new' ? 'esti_registered_by_hand' : 'esti_correction_done'
  const result = await busyOnRegistrationLock(action, () =>
    deps.db.transaction((tx) =>
      portalActionInTransaction(tx, input, deps, target),
    ),
  )
  logInfo(result.ok ? action : `${action}_refused`, {
    registrationId: input.registrationId,
    ...(result.ok ? {} : { kind: result.error.kind }),
  })
  return result
}
