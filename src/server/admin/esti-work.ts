// The ЕСТИ page: rows waiting per apartment, the export (one file for one place), batches waiting to be marked
// submitted or discarded, the batch history and the corrections due. Plain functions for the server functions in
// esti.ts. The file body holds the guests' personal data: it goes back to the caller once and is never logged or
// stored; the page shows only masked guest names.
import {
  discardEstiBatch,
  markCorrectionDone,
  markRegisteredByHand,
  undoEstiBatchSubmission,
  markEstiBatchSubmitted,
  planEstiPage,
  setEstiRegistrationIdByOwner,
} from '#/flows/esti-batch-admin'
import type {
  BatchActionError,
  CorrectionDoneError,
  CorrectionDueItem,
  CorrectionField,
  EstiIdSetError,
  EstiPagePlan,
} from '#/flows/esti-batch-admin'
import { exportEsti, isRowDueForExport } from '#/flows/export-esti'
import type { EstiGuestReview } from '#/flows/esti-guest-coverage'
import { changePortalConfirmation } from '#/flows/esti-portal-confirmation'
import type { PortalConfirmationInput } from '#/flows/esti-portal-confirmation'
import { maskedGuestNames } from '#/flows/masked-name'
import type {
  RegistrationPlanDeps,
  SettledGuest,
} from '#/flows/plan-registrations'
import type { AppServices } from '#/flows/services'
import {
  listBatchHistory,
  listBatchRegistrations,
  listOpenBatches,
  listPendingRegistrations,
} from '#/modules/registration/index.server'
import type {
  ChannelErrorKind,
  RegistrationAction,
} from '#/modules/registration'
import type {
  RegistrationBatchRecord,
  RegistrationRecord,
} from '#/modules/registration/index.server'
import { getSettings } from '#/modules/settings/index.server'
import { listApartments } from '#/modules/stays/index.server'
import type { ApartmentRecord } from '#/modules/stays/index.server'
import type { Result } from '#/shared/result'
import { sofiaDateOf } from '#/shared/sofia-time'

const HISTORY_LIMIT = 20

export interface EstiOwnerDeps {
  /** Carries the ЕСТИ channel and the row-hash key too, both built in the container. */
  readonly services: AppServices
  /** How long the page waits for the registration lock (default 5 s); tests shorten it. */
  readonly lockWaitMs?: number
}

/** Rows the export would carry now (NEW from the arrival day; UPD/DEL only while the CSV carries corrections). */
export interface ApartmentRows {
  readonly id: string
  readonly code: string
  readonly blocked: number
  readonly hasPrice: boolean
  readonly waitingNew: number
  readonly waitingUpd: number
  readonly waitingDel: number
  /** NEW rows ready but before their guests' arrival day: the export leaves them for now. */
  readonly waitingForArrival: number
  /** False while the apartment has no ЕСТИ place id: nothing can be exported for it. */
  readonly hasPlaceId: boolean
}

/** One row of a batch: whose entry it is (masked name) and the id ЕСТИ shows for it, once the owner stored it. */
export interface BatchRowItem {
  readonly registrationId: string
  readonly action: RegistrationAction
  /** First name and initial; null once purged. */
  readonly guestName: string | null
  readonly estiRegistrationId: string | null
}

export interface BatchItem {
  readonly id: string
  readonly apartmentCode: string
  readonly rowCount: number
  readonly exportedAt: string | null
  /** Open batches have neither; finished ones one of the two. */
  readonly state: 'open' | 'submitted' | 'discarded'
  readonly finishedAt: string | null
  /** Empty for a discarded batch (its rows went back to waiting). */
  readonly rows: readonly BatchRowItem[]
}

export interface CorrectionItem {
  readonly registrationId: string
  readonly stayId: string
  readonly apartmentCode: string
  readonly action: Exclude<RegistrationAction, 'NEW'>
  readonly arrivalOn: string | null
  readonly departureOn: string | null
  readonly room: string | null
  /** The id ЕСТИ shows for the entry, as the owner stored it on the batch view; null when not stored. */
  readonly estiRegistrationId: string | null
  /** Which guest (first name and initial, as on the stay page); null once purged. */
  readonly guestName: string | null
  /** UPD: what changed, by name only; DEL: empty. */
  readonly changedFields: readonly CorrectionField[]
}

export interface EstiGuestItem {
  readonly guestId: string
  readonly stayId: string
  readonly guestName: string | null
  readonly position: number
  readonly apartmentCode: string | null
  readonly arrivalOn: string
  readonly state:
    | Exclude<SettledGuest['state'], 'pending'>
    | 'ready'
    | 'waiting'
    | 'correction_due'
  readonly reason: SettledGuest['reason']
  /** Only a current NEW row due for export can be marked registered by hand. */
  readonly manualRegistrationId: string | null
}

function guestItems(
  plan: EstiPagePlan | null,
  names: ReadonlyMap<string, string | null>,
  codes: ReadonlyMap<string, string>,
  today: string,
  correctionsInCsv: boolean,
): readonly EstiGuestItem[] {
  if (!plan) return []
  const pending = new Map(plan.pending.map((r) => [r.id, r]))
  const exportable = new Set(plan.exportableIds)
  function stateOf(
    guest: SettledGuest,
    row: RegistrationRecord | undefined,
  ): EstiGuestItem['state'] {
    if (guest.state !== 'pending') return guest.state
    if (!row || !exportable.has(row.id)) return 'held'
    if (!isRowDueForExport(row, today)) return 'waiting'
    if (row.action !== 'NEW' && !correctionsInCsv) return 'correction_due'
    return 'ready'
  }
  return plan.guests.map((g): EstiGuestItem => {
    const row = g.registrationId ? pending.get(g.registrationId) : undefined
    const state = stateOf(g, row)
    return {
      guestId: g.guestId,
      stayId: g.stayId,
      guestName: names.get(g.guestId) ?? null,
      position: g.position,
      apartmentCode: g.apartmentId ? (codes.get(g.apartmentId) ?? null) : null,
      arrivalOn: g.arrivalOn,
      state,
      reason: g.reason,
      manualRegistrationId:
        state === 'ready' && row?.action === 'NEW' ? row.id : null,
    }
  })
}

export type EstiReviewItem = Omit<EstiGuestReview, 'apartmentId'> & {
  readonly apartmentCode: string | null
}

export interface EstiPageView {
  readonly missingGuests: readonly EstiReviewItem[]
  readonly confirmedInPortal: readonly EstiReviewItem[]
  readonly guests: readonly EstiGuestItem[]
  /** The registration lock stayed taken for 5 s: nothing was planned, the counts may be out of date. */
  readonly busy: boolean
  readonly correctionsInCsv: boolean
  readonly apartments: readonly ApartmentRows[]
  readonly openBatches: readonly BatchItem[]
  readonly history: readonly BatchItem[]
  readonly corrections: readonly CorrectionItem[]
}

/** The page's own wait (tests), else the services' one, else the flows' default (LOCK_WAIT_MS). */
function lockWaitOf(deps: EstiOwnerDeps): number | undefined {
  return deps.lockWaitMs ?? deps.services.lockWaitMs
}

async function planDepsOf(deps: EstiOwnerDeps): Promise<
  RegistrationPlanDeps & {
    readonly correctionsInCsv: boolean
    readonly estiReminderTime: string
  }
> {
  const { services } = deps
  const s = await getSettings(services.db, [
    'stay.check_in_time',
    'stay.check_out_time',
    'esti.corrections_in_csv',
    'esti.reminder_time',
  ])
  return {
    db: services.db,
    cipher: services.cipher,
    hashKey: services.rowHashKey,
    now: services.now,
    stayTimes: {
      checkInTime: s['stay.check_in_time'],
      checkOutTime: s['stay.check_out_time'],
    },
    correctionsInCsv: s['esti.corrections_in_csv'],
    estiReminderTime: s['esti.reminder_time'],
  }
}

function batchItem(
  batch: RegistrationBatchRecord,
  codes: ReadonlyMap<string, string>,
  rows: readonly RegistrationRecord[],
  names: ReadonlyMap<string, string | null>,
): BatchItem {
  const finishedAt = batch.submittedAt ?? batch.discardedAt
  return {
    id: batch.id,
    apartmentCode: codes.get(batch.apartmentId) ?? '?',
    rowCount: batch.rowCount,
    exportedAt: batch.exportedAt?.toISOString() ?? null,
    state:
      batch.submittedAt !== null
        ? 'submitted'
        : batch.discardedAt !== null
          ? 'discarded'
          : 'open',
    finishedAt: finishedAt?.toISOString() ?? null,
    rows: rows
      .filter((row) => row.batchId === batch.id)
      .map((row) => ({
        registrationId: row.id,
        action: row.action,
        guestName: names.get(row.guestId) ?? null,
        estiRegistrationId: row.estiRegistrationId,
      })),
  }
}

function correctionItem(
  due: CorrectionDueItem,
  codes: ReadonlyMap<string, string>,
  names: ReadonlyMap<string, string | null>,
): CorrectionItem | null {
  if (due.action === 'NEW') return null
  return {
    registrationId: due.registrationId,
    stayId: due.stayId,
    apartmentCode: codes.get(due.apartmentId) ?? '?',
    action: due.action,
    arrivalOn: due.snapshot?.arrivalOn ?? null,
    departureOn: due.snapshot?.departureOn ?? null,
    room: due.snapshot?.room ?? null,
    estiRegistrationId: due.estiRegistrationId,
    guestName: names.get(due.guestId) ?? null,
    changedFields: due.changedFields,
  }
}

/** Whether the export would carry this pending row now (it also needs the plan to call it exportable). */
function carriedNow(
  row: RegistrationRecord,
  today: string,
  correctionsInCsv: boolean,
): boolean {
  if (row.action !== 'NEW') return correctionsInCsv
  return isRowDueForExport(row, today)
}

function rowsOf(
  apartment: ApartmentRecord,
  pending: readonly RegistrationRecord[],
  guests: readonly EstiGuestItem[],
  isCarried: (row: RegistrationRecord) => boolean,
): ApartmentRows {
  const mine = pending.filter((row) => row.apartmentId === apartment.id)
  const carried = mine.filter(isCarried)
  const count = (action: RegistrationAction): number =>
    carried.filter((row) => row.action === action).length
  return {
    id: apartment.id,
    code: apartment.code,
    blocked: guests.filter(
      (g) => g.state === 'blocked' && g.apartmentCode === apartment.code,
    ).length,
    hasPrice: apartment.estiAvgNightPrice !== null,
    waitingNew: count('NEW'),
    waitingUpd: count('UPD'),
    waitingDel: count('DEL'),
    waitingForArrival: guests.filter(
      (g) => g.state === 'waiting' && g.apartmentCode === apartment.code,
    ).length,
    hasPlaceId: apartment.estiPlaceUin !== null,
  }
}

/** The page's plan, or the stored pending rows unplanned when the lock stayed busy. */
async function planOrBusy(
  deps: EstiOwnerDeps,
  plan: Awaited<ReturnType<typeof planDepsOf>>,
): Promise<{ readonly busy: boolean; readonly plan: EstiPagePlan | null }> {
  const planned = await planEstiPage({ ...plan, lockWaitMs: deps.lockWaitMs })
  return planned.ok
    ? { busy: false, plan: planned.value }
    : { busy: true, plan: null }
}

/**
 * The page. It plans first, whatever `esti.corrections_in_csv`, so the waiting counts and the
 * corrections say what today's data says; "waiting" counts only the rows the export would carry. When the
 * registration lock stays taken for 5 s the page says busy and leaves out the waiting counts and the corrections.
 */
export async function loadEstiPage(deps: EstiOwnerDeps): Promise<EstiPageView> {
  const { db, cipher } = deps.services
  const plan = await planDepsOf(deps)
  const today = sofiaDateOf(plan.now())
  const { busy, plan: planned } = await planOrBusy(deps, plan)
  const [apartments, pending, open, history] = await Promise.all([
    listApartments(db),
    planned === null ? listPendingRegistrations(db) : planned.pending,
    listOpenBatches(db),
    listBatchHistory(db, HISTORY_LIMIT),
  ])
  const exportable = planned === null ? null : new Set(planned.exportableIds)
  const isCarried = (row: RegistrationRecord): boolean =>
    (exportable === null || exportable.has(row.id)) &&
    carriedNow(row, today, plan.correctionsInCsv)
  const batchRows = await listBatchRegistrations(db, [
    ...open.map((b) => b.id),
    ...history.map((b) => b.id),
  ])
  const corrections = planned?.corrections ?? []
  const names = await maskedGuestNames(db, cipher, [
    ...(planned?.guests ?? []).map((g) => g.stayId),
    ...batchRows.map((row) => row.stayId),
    ...corrections.map((c) => c.stayId),
  ])
  const codes = new Map(apartments.map((a) => [a.id, a.code]))
  const guests = guestItems(planned, names, codes, today, plan.correctionsInCsv)
  const reviews = (planned?.reviews ?? []).map(
    ({ apartmentId, ...review }) => ({
      ...review,
      apartmentCode: apartmentId ? (codes.get(apartmentId) ?? null) : null,
    }),
  )
  return {
    busy,
    guests,
    missingGuests: reviews.filter((row) => row.confirmedAt === null),
    confirmedInPortal: reviews.filter((row) => row.confirmedAt !== null),
    correctionsInCsv: plan.correctionsInCsv,
    // Busy: the plan was not made, so no waiting counts and no corrections; the page says "not checked".
    apartments: busy
      ? []
      : apartments.map((a) => rowsOf(a, pending, guests, isCarried)),
    openBatches: open.map((b) => batchItem(b, codes, batchRows, names)),
    history: history.map((b) => batchItem(b, codes, batchRows, names)),
    corrections: corrections.flatMap(
      (c) => correctionItem(c, codes, names) ?? [],
    ),
  }
}

export type ExportOutcome =
  | {
      readonly kind: 'file'
      readonly blocked: number
      readonly filename: string
      /** The exact file: BOM, semicolons, CRLF. Hands it to the browser, nothing else. */
      readonly body: string
      readonly rowCount: number
      readonly newRows: number
      readonly updRows: number
      readonly delRows: number
      readonly moreFiles: number
      readonly correctionsDue: number
    }
  | {
      readonly kind: 'nothing_to_export'
      readonly correctionsDue: number
      readonly waitingForArrival: number
    }
  | {
      readonly kind: 'refused'
      readonly reason: ChannelErrorKind
      /** Names a row and a column, never a value. */
      readonly detail: string
    }
  | { readonly kind: 'blocked'; readonly blocked: number }
  | { readonly kind: 'conflict' }
  | { readonly kind: 'apartment_not_found' }
  /** Another registration write held the lock past its wait: no file was made; the owner tries again. */
  | { readonly kind: 'busy' }

/** "Export" for one apartment: writes the batch and returns its file. */
export async function exportForOwner(
  deps: EstiOwnerDeps,
  apartmentId: string,
): Promise<ExportOutcome> {
  const plan = await planDepsOf(deps)
  const result = await exportEsti(
    { apartmentId },
    {
      ...plan,
      channel: deps.services.estiChannel,
      lockWaitMs: lockWaitOf(deps),
    },
  )
  if (result.ok) {
    const { value } = result
    return {
      kind: 'file',
      blocked: value.blocked,
      filename: value.filename,
      body: value.body,
      rowCount: value.rowCount,
      newRows: value.counts.NEW,
      updRows: value.counts.UPD,
      delRows: value.counts.DEL,
      moreFiles: value.moreFiles,
      correctionsDue: value.correctionsDue,
    }
  }
  const { error } = result
  if (error.kind === 'channel_refused') {
    return { kind: 'refused', reason: error.reason, detail: error.detail }
  }
  return error
}

/** A batch-row action's answer: the flow's own error kind, so the page's words for it can be checked against it. */
export type ActionOutcome<TReason extends string = string> =
  { readonly ok: true } | { readonly ok: false; readonly reason: TReason }

function outcomeOf<TReason extends string>(
  result: Result<unknown, { readonly kind: TReason }>,
): ActionOutcome<TReason> {
  return result.ok ? { ok: true } : { ok: false, reason: result.error.kind }
}

export async function changePortalConfirmationForOwner(
  deps: EstiOwnerDeps,
  input: PortalConfirmationInput,
) {
  return outcomeOf(
    await changePortalConfirmation(input, {
      ...(await planDepsOf(deps)),
      lockWaitMs: lockWaitOf(deps),
    }),
  )
}

export async function markSubmittedForOwner(
  services: AppServices,
  batchId: string,
): Promise<ActionOutcome<BatchActionError['kind']>> {
  const result = await markEstiBatchSubmitted(
    { batchId },
    { db: services.db, now: services.now, lockWaitMs: services.lockWaitMs },
  )
  return outcomeOf(result)
}

export async function undoSubmittedForOwner(
  services: AppServices,
  batchId: string,
) {
  return outcomeOf(await undoEstiBatchSubmission({ batchId }, services))
}

export async function registeredByHandForOwner(
  deps: EstiOwnerDeps,
  input: { readonly stayId: string; readonly registrationId: string },
) {
  return outcomeOf(
    await markRegisteredByHand(input, {
      ...(await planDepsOf(deps)),
      lockWaitMs: lockWaitOf(deps),
    }),
  )
}

export async function discardForOwner(
  services: AppServices,
  batchId: string,
): Promise<ActionOutcome<BatchActionError['kind']>> {
  const result = await discardEstiBatch(
    { batchId },
    { db: services.db, now: services.now, lockWaitMs: services.lockWaitMs },
  )
  return outcomeOf(result)
}

export async function correctionDoneForOwner(
  deps: EstiOwnerDeps,
  input: { readonly stayId: string; readonly registrationId: string },
): Promise<ActionOutcome<CorrectionDoneError['kind']>> {
  const plan = await planDepsOf(deps)
  const result = await markCorrectionDone(input, {
    ...plan,
    lockWaitMs: lockWaitOf(deps),
  })
  return outcomeOf(result)
}

/** "Save" of the ЕСТИ id on one batch row; an empty value clears it. */
export async function estiIdForOwner(
  services: AppServices,
  registrationId: string,
  value: string,
): Promise<ActionOutcome<EstiIdSetError['kind']>> {
  const result = await setEstiRegistrationIdByOwner(
    { registrationId, value },
    {
      db: services.db,
      cipher: services.cipher,
      now: services.now,
      lockWaitMs: services.lockWaitMs,
    },
  )
  return outcomeOf(result)
}
