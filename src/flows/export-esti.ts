// The ЕСТИ export for one apartment (architecture 7.4 steps 2-3): plan first (so the file says what today's data
// says), take exactly the settled plan's exportable rows of that apartment joined with the stored rows, make one
// batch for one place (NEW rows first), hand it to the RegistrationChannel and return the file to the caller. The
// file is never stored. All in one transaction with the audit entry: a refusal by the channel rolls everything
// back, so no batch is left without its file and no row is marked exported that no file carries.
import { recordAudit } from '#/modules/audit/index.server'
import { buildExportBatches, isRowHashCurrent } from '#/modules/registration'
import {
  createExportBatch,
  listPendingRegistrations,
} from '#/modules/registration/index.server'
import type {
  ActionCounts,
  ChannelErrorKind,
  ExportBatch,
  ExportCandidate,
  ExportableRow,
  PlanApartment,
  RegistrationChannel,
} from '#/modules/registration'
import type { RegistrationRecord } from '#/modules/registration/index.server'
import type { AppDb } from '#/platform/db/client'
import { isLockTimeout } from '#/platform/db/lock-timeout'
import { logError, logInfo } from '#/platform/log'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { sofiaDateOf } from '#/shared/sofia-time'
import { isRowDueForExport } from './esti-due-rule'
import {
  loadPlanApartments,
  lockRegistrations,
  registrationWindow,
  settleStays,
  stayIdsToPlan,
} from './plan-registrations'
import type { RegistrationPlanDeps } from './plan-registrations'

export { NEW_ROW_EXPORT_RULE, isRowDueForExport } from './esti-due-rule'
export type { NewRowExportRule } from './esti-due-rule'

export interface ExportEstiDeps extends RegistrationPlanDeps {
  readonly channel: RegistrationChannel
  /** `esti.corrections_in_csv`: off until O5/P0.5 confirms how ЕСТИ matches UPD and DEL rows. */
  readonly correctionsInCsv: boolean
  /** How long to wait for the registration lock (default LOCK_WAIT_MS, 5 s); then the answer is `busy`. */
  readonly lockWaitMs?: number
}

export interface ExportEstiInput {
  readonly apartmentId: string
}

export interface EstiExport {
  readonly batchId: string
  readonly blocked: number
  /** The download: stream it to the owner's browser, never store or log it (it holds the guests' data). */
  readonly filename: string
  readonly body: string
  readonly rowCount: number
  readonly counts: ActionCounts
  /** More files are waiting at this apartment (rows reported at an earlier place uin): export again. */
  readonly moreFiles: number
  /** UPD/DEL rows of this apartment kept out of the CSV: the corrections-due list. */
  readonly correctionsDue: number
}

export type ExportEstiError =
  | { readonly kind: 'apartment_not_found' }
  | { readonly kind: 'blocked'; readonly blocked: number }
  /** The registration lock stayed taken past its wait: no batch was written; the owner tries again. */
  | { readonly kind: 'busy' }
  | {
      readonly kind: 'nothing_to_export'
      readonly correctionsDue: number
      /** NEW rows ready but before their arrival day. */
      readonly waitingForArrival: number
    }
  /** The channel refused the batch (e.g. a cell that starts like a formula); `detail` names row and column only. */
  | {
      readonly kind: 'channel_refused'
      readonly reason: ChannelErrorKind
      readonly detail: string
    }
  /** Rows changed under the export; nothing was written. Try again. */
  | { readonly kind: 'conflict' }

class Rollback extends Error {
  constructor(readonly failure: ExportEstiError) {
    super('ЕСТИ export rolled back')
  }
}

function toCandidate(
  row: RegistrationRecord,
  exportable: ExportableRow,
  apartment: PlanApartment,
): ExportCandidate {
  return {
    registrationId: row.id,
    apartmentId: row.apartmentId,
    apartmentCode: apartment.code,
    placeUin: row.placeUin,
    registerUin: row.registerUin,
    estiRegistrationId: row.estiRegistrationId,
    action: row.action,
    content: exportable.content,
  }
}

interface Candidates {
  readonly blocked: number
  readonly due: readonly ExportCandidate[]
  readonly waitingForArrival: number
}

/**
 * The stored pending rows of the apartment that the settled plan calls exportable, with the plan's content (never
 * rebuilt here). A stored hash that does not match that content would mean exporting under a stale hash: a bug,
 * so the whole export stops.
 */
function candidatesOf(
  pending: readonly RegistrationRecord[],
  exportable: readonly ExportableRow[],
  apartment: PlanApartment,
  deps: ExportEstiDeps,
): Omit<Candidates, 'blocked'> {
  const byId = new Map(exportable.map((row) => [row.registrationId, row]))
  const today = sofiaDateOf(deps.now())
  const ready = pending.flatMap((row) => {
    const planned = byId.get(row.id)
    if (planned === undefined) return []
    if (!isRowHashCurrent(row.rowHash, planned.content, deps.hashKey))
      throw new Error('An exportable registration row has a stale row hash')
    return [{ row, candidate: toCandidate(row, planned, apartment) }]
  })
  const due = ready.filter(({ row }) => isRowDueForExport(row, today))
  return {
    due: due.map(({ candidate }) => candidate),
    waitingForArrival: ready.length - due.length,
  }
}

/** Plans every stay that could have rows (so moves and cancellations reach this place too), then picks the rows. */
async function plannedCandidates(
  tx: AppDb,
  deps: ExportEstiDeps,
  apartment: PlanApartment,
): Promise<Candidates> {
  const ids = await stayIdsToPlan(
    tx,
    deps.cipher,
    registrationWindow(deps.now()),
  )
  if (!ids.ok) throw new Error('The registration window is invalid')
  const settled = await settleStays(tx, deps, ids.value)
  const pending = await listPendingRegistrations(tx, {
    apartmentId: apartment.id,
  })
  const guests = settled.flatMap((s) => s.guests)
  return {
    ...candidatesOf(
      pending,
      settled.flatMap((s) => s.exportable),
      apartment,
      deps,
    ),
    blocked: guests.filter(
      (g) =>
        g.state === 'blocked' &&
        (g.apartmentId === apartment.id || g.apartmentId === null),
    ).length,
  }
}

async function writeBatch(
  tx: AppDb,
  deps: ExportEstiDeps,
  batch: ExportBatch,
  at: Date,
): Promise<{
  readonly batchId: string
  readonly filename: string
  readonly body: string
}> {
  const created = await createExportBatch(tx, {
    apartmentId: batch.apartmentId,
    placeUin: batch.placeUin,
    registrationIds: batch.registrationIds,
    at,
  })
  if (!created.ok) throw new Rollback({ kind: 'conflict' })
  const file = await deps.channel.deliver({
    batchId: created.value.id,
    placeUin: batch.placeUin,
    apartmentCode: batch.apartmentCode,
    generatedAt: at,
    rows: batch.rows,
  })
  if (!file.ok)
    throw new Rollback({
      kind: 'channel_refused',
      reason: file.error.kind,
      detail: file.error.detail,
    })
  await recordAudit(tx, {
    actor: 'owner',
    action: 'esti_exported',
    subjectType: 'esti_batch',
    subjectId: created.value.id,
    details: { batchId: created.value.id, rowCount: batch.rowCount },
  })
  return { batchId: created.value.id, ...file.value }
}

async function exportInTransaction(
  tx: AppDb,
  input: ExportEstiInput,
  deps: ExportEstiDeps,
): Promise<Result<EstiExport, ExportEstiError>> {
  await lockRegistrations(tx, deps.lockWaitMs)
  const apartments = await loadPlanApartments(tx)
  const apartment = apartments.find((a) => a.id === input.apartmentId)
  if (apartment === undefined) return err({ kind: 'apartment_not_found' })
  const candidates = await plannedCandidates(tx, deps, apartment)
  const plan = buildExportBatches(candidates.due, {
    correctionsInCsv: deps.correctionsInCsv,
  })
  const batch = plan.batches.at(0)
  const correctionsDue = plan.correctionsDue.length
  if (batch === undefined && candidates.blocked > 0)
    return err({ kind: 'blocked', blocked: candidates.blocked })
  if (batch === undefined)
    return err({
      kind: 'nothing_to_export',
      correctionsDue,
      waitingForArrival: candidates.waitingForArrival,
    })
  const file = await writeBatch(tx, deps, batch, deps.now())
  return ok({
    ...file,
    blocked: candidates.blocked,
    rowCount: batch.rowCount,
    counts: batch.counts,
    moreFiles: plan.batches.length - 1,
    correctionsDue,
  })
}

function logOutcome(
  input: ExportEstiInput,
  result: Result<EstiExport, ExportEstiError>,
): void {
  if (result.ok) {
    const { batchId, rowCount, counts, moreFiles, correctionsDue } =
      result.value
    logInfo('esti_exported', {
      apartmentId: input.apartmentId,
      batchId,
      rowCount,
      newRows: counts.NEW,
      updRows: counts.UPD,
      delRows: counts.DEL,
      moreFiles,
      correctionsDue,
    })
    return
  }
  logInfo('esti_export_skipped', {
    apartmentId: input.apartmentId,
    kind: result.error.kind,
  })
}

/** "Export" on the ЕСТИ page: one file for one place of the apartment, returned for download. */
export async function exportEsti(
  input: ExportEstiInput,
  deps: ExportEstiDeps,
): Promise<Result<EstiExport, ExportEstiError>> {
  try {
    const result = await deps.db.transaction((tx) =>
      exportInTransaction(tx, input, deps),
    )
    logOutcome(input, result)
    return result
  } catch (error) {
    if (isLockTimeout(error)) {
      logInfo('esti_busy', { action: 'esti_exported' })
      return err({ kind: 'busy' })
    }
    if (!(error instanceof Rollback)) throw error
    // The channel's detail names a row and a column, never a value; it is still kept out of the log line.
    logError('esti_export_refused', null, {
      apartmentId: input.apartmentId,
      kind: error.failure.kind,
    })
    return err(error.failure)
  }
}
