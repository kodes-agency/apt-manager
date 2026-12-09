// Plans the ЕСТИ rows of one stay, or of every stay in a window (architecture 7.4 step 1): loads the stay with its
// effective times, the decrypted guests, the apartments' ЕСТИ settings and the stored rows, runs
// planRegistrationRows and writes its plan, re-planning until nothing is added or voided. Returns, per stay, the
// blockers (field names and kinds, never a value) for the ЕСТИ page and the arrival-day alert step. The settle
// helpers are exported so the export and the batch admin flows plan inside their own transaction.
import { listGuests } from '#/modules/check-in/index.server'
import type { GuestRecord } from '#/modules/check-in/index.server'
import {
  applyRegistrationPlan,
  listPendingRegistrations,
  listStayRegistrations,
} from '#/modules/registration/index.server'
import { planRegistrationRows } from '#/modules/registration'
import type {
  ExportableRow,
  HashKey,
  PlanApartment,
  PlanBlocker,
  PlanGuest,
  PlanStay,
} from '#/modules/registration'
import {
  listApartments,
  getStayRecord,
  listStaysInWindow,
} from '#/modules/stays/index.server'
import { effectiveStayTimes } from '#/modules/stays'
import type { StayRecord, StayTimeSettings } from '#/modules/stays'
import type { StayWindow } from '#/modules/stays/index.server'
import type { FieldCipher } from '#/platform/crypto/field-encryption'
import type { AppDb } from '#/platform/db/client'
import {
  isLockTimeout,
  lockNamedXact,
  withLockTimeout,
} from '#/platform/db/lock-timeout'
import { logInfo } from '#/platform/log'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { addDays, sofiaDateOf, sofiaTimeOf } from '#/shared/sofia-time'

/** Stays that left up to this many days ago are still planned (a late cancellation or date fix gives a DEL/UPD). */
export const REGISTRATION_PAST_DAYS = 31
/** Bookings arrive up to about 500 days ahead (the same reach as the door-code reconciler). */
export const REGISTRATION_AHEAD_DAYS = 550
/** A plan settles in one or two rounds; more means the rules and the stored rows disagree (a bug, not data). */
const MAX_PLAN_ROUNDS = 5

/** What every registration flow needs; the caller reads the settings and derives the key (container.ts). */
export interface RegistrationPlanDeps {
  readonly db: AppDb
  readonly cipher: FieldCipher
  /** rowHashKeyFromEnv(env): 32 bytes. */
  readonly hashKey: HashKey
  readonly now: () => Date
  /** `stay.check_in_time` / `stay.check_out_time`. */
  readonly stayTimes: StayTimeSettings
}

/** One stay after planning: what changed and what is still in the way (ids, kinds and field names only). */
export interface SettledStay {
  readonly stayId: string
  readonly shortId: string
  readonly apartmentId: string | null
  readonly arrivalOn: string
  readonly added: number
  readonly voided: number
  readonly blockers: readonly PlanBlocker[]
  /** Pending rows that say what today's data says, with the content to put in a file. */
  readonly exportable: readonly ExportableRow[]
}

export type PlanTarget =
  | { readonly stayId: string }
  /** Every stay present in the window, plus every stay that still has pending rows. */
  | { readonly window: StayWindow }

/** One stay for the ЕСТИ page and the alert step: ids, counts, kinds and field names, never a personal value. */
export interface StayPlanState extends Omit<SettledStay, 'exportable'> {
  /** The pending rows ready to go in a file (or onto the corrections list). */
  readonly exportableIds: readonly string[]
}

export interface PlanSummary {
  readonly stays: readonly StayPlanState[]
  readonly added: number
  readonly voided: number
}

export type PlanError = 'stay_not_found' | 'invalid_window'

const LOCK_NAME = 'registration.plan'

/**
 * Serialises every registration write (plan, export, batch actions) with one transaction-scoped advisory lock: two
 * runs planning the same guest at once would each add a NEW row. Call it first inside the transaction. The wait is
 * bounded (LOCK_WAIT_MS unless the transaction already has a shorter bound, or `waitMs` is given: tests).
 */
export async function lockRegistrations(
  tx: AppDb,
  waitMs?: number,
): Promise<void> {
  if (waitMs !== undefined) await withLockTimeout(tx, waitMs)
  await lockNamedXact(tx, LOCK_NAME)
}

/** The registration lock stayed taken past its wait: nothing was written; the owner tries again in a moment. */
export type RegistrationsBusy = { readonly kind: 'busy' }

/**
 * Runs an owner's registration write. When the registration lock stays taken past its wait (an export, the planning
 * of the 5-minute run or another action in flight), the answer is `busy`, which the ЕСТИ page puts as "try again in
 * a moment", instead of a server error.
 */
export async function busyOnRegistrationLock<T, TError>(
  action: string,
  write: () => Promise<Result<T, TError>>,
): Promise<Result<T, TError | RegistrationsBusy>> {
  try {
    return await write()
  } catch (error: unknown) {
    if (!isLockTimeout(error)) throw error
    logInfo('esti_busy', { action })
    return err({ kind: 'busy' })
  }
}

/** Every apartment with its ЕСТИ settings (place uin, floor, default night price live on the apartment row). */
export async function loadPlanApartments(
  db: AppDb,
): Promise<readonly PlanApartment[]> {
  const apartments = await listApartments(db)
  return apartments.map((row) => ({
    id: row.id,
    code: row.code,
    floor: row.floor,
    placeUin: row.estiPlaceUin,
    defaultNightPrice: row.estiAvgNightPrice,
  }))
}

/** The stay as the registration rules see it: effective Sofia wall times, and which of them are the stay's own. */
export function toPlanStay(
  record: StayRecord,
  stayTimes: StayTimeSettings,
): PlanStay {
  const times = effectiveStayTimes(record, stayTimes)
  return {
    id: record.id,
    status: record.status,
    apartmentId: record.apartmentId,
    arrivalOn: record.arrivalOn,
    departureOn: record.departureOn,
    isNoShow: record.noShowAt !== null,
    leftEarlyOn: record.leftEarlyOn,
    priceOverride: record.estiPriceOverride,
    checkInTime: times.checkInAt === null ? null : sofiaTimeOf(times.checkInAt),
    checkOutTime:
      times.checkOutAt === null ? null : sofiaTimeOf(times.checkOutAt),
    checkInOverridden: record.timesOverridden && record.checkInAt !== null,
    checkOutOverridden: record.timesOverridden && record.checkOutAt !== null,
  }
}

export function toPlanGuest(guest: GuestRecord): PlanGuest {
  return {
    id: guest.id,
    status: guest.status,
    arrivalOn: guest.arrivalOn,
    departureOn: guest.departureOn,
    identity: guest.identity,
  }
}

interface StayInputs {
  readonly record: StayRecord
  readonly stay: PlanStay
  readonly guests: readonly PlanGuest[]
}

async function loadStayInputs(
  tx: AppDb,
  deps: RegistrationPlanDeps,
  stayId: string,
): Promise<StayInputs | null> {
  // Registration rows carry the guests' own data, never the lead name, so it is not decrypted here.
  const record = await getStayRecord(tx, deps.cipher, stayId, {
    decryptName: false,
  })
  if (record === null) return null
  const guests = await listGuests(tx, deps.cipher, stayId)
  return {
    record,
    stay: toPlanStay(record, deps.stayTimes),
    guests: guests.map(toPlanGuest),
  }
}

interface Rounds {
  readonly added: number
  readonly voided: number
}

/** Plans one stay until it is settled. Run inside a transaction that holds lockRegistrations. */
async function settleLoaded(
  tx: AppDb,
  deps: RegistrationPlanDeps,
  inputs: StayInputs,
  apartments: readonly PlanApartment[],
): Promise<SettledStay> {
  let total: Rounds = { added: 0, voided: 0 }
  for (let round = 0; round < MAX_PLAN_ROUNDS; round += 1) {
    const plan = planRegistrationRows({
      stay: inputs.stay,
      guests: inputs.guests,
      apartments,
      existingRows: await listStayRegistrations(tx, inputs.stay.id),
      hashKey: deps.hashKey,
    })
    if (plan.toAdd.length === 0 && plan.toVoid.length === 0) {
      const { record } = inputs
      return {
        stayId: record.id,
        shortId: record.shortId,
        apartmentId: record.apartmentId,
        arrivalOn: record.arrivalOn,
        ...total,
        blockers: plan.blockers,
        exportable: plan.exportable,
      }
    }
    const applied = await applyRegistrationPlan(tx, plan)
    // Not pending any more: the rows moved under us; the next round plans from fresh rows.
    if (applied.ok)
      total = {
        added: total.added + applied.value.added,
        voided: total.voided + applied.value.voided,
      }
  }
  throw new Error('The registration plan did not settle')
}

/** Settles one stay (null if there is no such stay). Run inside a transaction that holds lockRegistrations. */
export async function settleStay(
  tx: AppDb,
  deps: RegistrationPlanDeps,
  stayId: string,
  apartments: readonly PlanApartment[],
): Promise<SettledStay | null> {
  const inputs = await loadStayInputs(tx, deps, stayId)
  return inputs === null ? null : settleLoaded(tx, deps, inputs, apartments)
}

/** The window every export and the corrections list plan: recent and upcoming stays. */
export function registrationWindow(now: Date): StayWindow {
  const today = sofiaDateOf(now)
  return {
    fromDay: addDays(today, -REGISTRATION_PAST_DAYS),
    toDay: addDays(today, REGISTRATION_AHEAD_DAYS),
  }
}

/** The stays present in the window and every stay with pending rows (wherever its dates are), each once. */
export async function stayIdsToPlan(
  tx: AppDb,
  cipher: FieldCipher,
  window: StayWindow,
): Promise<Result<readonly string[], 'invalid_window'>> {
  const listed = await listStaysInWindow(tx, cipher, window, {
    decryptName: false,
  })
  if (!listed.ok) return listed
  const pending = await listPendingRegistrations(tx)
  return ok([
    ...new Set([
      ...listed.value.map((stay) => stay.id),
      ...pending.map((row) => row.stayId),
    ]),
  ])
}

/** Settles each stay in turn, sharing one apartment read. Inside a transaction that holds lockRegistrations. */
export async function settleStays(
  tx: AppDb,
  deps: RegistrationPlanDeps,
  stayIds: readonly string[],
): Promise<readonly SettledStay[]> {
  const apartments = await loadPlanApartments(tx)
  let settled: readonly SettledStay[] = []
  for (const stayId of stayIds) {
    const one = await settleStay(tx, deps, stayId, apartments)
    if (one !== null) settled = [...settled, one]
  }
  return settled
}

function stateOf({ exportable, ...rest }: SettledStay): StayPlanState {
  return {
    ...rest,
    exportableIds: exportable.map((row) => row.registrationId),
  }
}

function summaryOf(stays: readonly SettledStay[]): PlanSummary {
  return {
    stays: stays.map(stateOf),
    added: stays.reduce((sum, s) => sum + s.added, 0),
    voided: stays.reduce((sum, s) => sum + s.voided, 0),
  }
}

/** One short transaction per stay, so a long window never holds the lock for long. */
async function planInOwnTransaction(
  deps: RegistrationPlanDeps,
  stayId: string,
): Promise<SettledStay | null> {
  return deps.db.transaction(async (tx) => {
    await lockRegistrations(tx)
    return settleStay(tx, deps, stayId, await loadPlanApartments(tx))
  })
}

async function stayIdsOf(
  deps: RegistrationPlanDeps,
  target: PlanTarget,
): Promise<Result<readonly string[], PlanError>> {
  if ('stayId' in target) return ok([target.stayId])
  return stayIdsToPlan(deps.db, deps.cipher, target.window)
}

/** Plans the ЕСТИ rows of one stay or of a window (the ЕСТИ page, the stay detail, the arrival-day alert step). */
export async function planRegistrations(
  target: PlanTarget,
  deps: RegistrationPlanDeps,
): Promise<Result<PlanSummary, PlanError>> {
  const ids = await stayIdsOf(deps, target)
  if (!ids.ok) return ids
  let settled: readonly SettledStay[] = []
  for (const stayId of ids.value) {
    const one = await planInOwnTransaction(deps, stayId)
    if (one !== null) settled = [...settled, one]
  }
  if ('stayId' in target && settled.length === 0) return err('stay_not_found')
  const summary = summaryOf(settled)
  logInfo('registrations_planned', {
    stays: settled.length,
    added: summary.added,
    voided: summary.voided,
    blocked: settled.filter((s) => s.blockers.length > 0).length,
  })
  return ok(summary)
}
