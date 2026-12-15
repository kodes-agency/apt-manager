// Settles the ЕСТИ rows of a stay (architecture 7.4 step 1): loads the stay with its effective times, the decrypted
// guests, the apartments' ЕСТИ settings and the stored rows, runs planRegistrationRows and writes its plan,
// re-planning until nothing is added or voided. Returns, per stay, the blockers (field names and kinds, never a
// value). The export and the batch admin flows call settleStay and settleStays inside their own transaction, after
// lockRegistrations.
import { listRegistrationGuests } from '#/modules/check-in/index.server'
import type { RegistrationGuest } from '#/modules/check-in/index.server'
import {
  applyRegistrationPlan,
  listPendingRegistrations,
  listStayRegistrations,
} from '#/modules/registration/index.server'
import type { RegistrationRecord } from '#/modules/registration/index.server'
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
import { estiGuestReview } from './esti-guest-coverage'
import type { EstiGuestReview } from './esti-guest-coverage'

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
  /** The owner page also asks for stays whose missing guests have no row to export. */
  readonly estiReminderTime?: string
}

/** One stay after planning: what changed and what is still in the way (ids, kinds and field names only). */
export interface SettledStay {
  readonly review?: EstiGuestReview
  readonly stayId: string
  readonly shortId: string
  readonly apartmentId: string | null
  readonly arrivalOn: string
  readonly added: number
  readonly voided: number
  readonly blockers: readonly PlanBlocker[]
  readonly guests: readonly SettledGuest[]
  /** Pending rows that say what today's data says, with the content to put in a file. */
  readonly exportable: readonly ExportableRow[]
}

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

export function toPlanGuest(guest: RegistrationGuest): PlanGuest {
  return {
    id: guest.id,
    status: guest.status,
    arrivalOn: guest.arrivalOn,
    departureOn: guest.departureOn,
    identity: guest.identity,
    identityUnreadable: guest.identityUnreadable,
  }
}

interface StayInputs {
  readonly record: StayRecord
  readonly stay: PlanStay
  readonly guests: readonly RegistrationGuest[]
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
  const guests = await listRegistrationGuests(tx, deps.cipher, stayId)
  return {
    record,
    stay: toPlanStay(record, deps.stayTimes),
    guests,
  }
}

export interface SettledGuest {
  readonly guestId: string
  readonly stayId: string
  readonly apartmentId: string | null
  readonly arrivalOn: string
  readonly position: number
  readonly reason: PlanBlocker['kind'] | null
  readonly registrationId: string | null
  readonly state:
    'blocked' | 'held' | 'pending' | 'exported' | 'submitted' | 'done_in_portal'
}

/** Only anonymous metadata leaves the planner. A stay-wide blocker applies to each confirmed guest. */
function settledGuests(
  inputs: StayInputs,
  rows: readonly RegistrationRecord[],
  blockers: readonly PlanBlocker[],
): readonly SettledGuest[] {
  const { stay } = inputs
  return inputs.guests.flatMap((guest): SettledGuest[] => {
    if (guest.purgedAt !== null) return []
    const live = rows.filter(
      (r) => r.guestId === guest.id && r.status !== 'void',
    )
    const blocker = blockers.find(
      (b) =>
        b.guestId === guest.id ||
        (b.guestId === null && guest.status === 'confirmed'),
    )
    if (
      !blocker &&
      !live.length &&
      (guest.status !== 'confirmed' ||
        stay.isNoShow ||
        stay.status === 'cancelled')
    )
      return []
    const pending =
      live.find((r) => r.status === 'pending' && r.action === 'NEW') ??
      live.find((r) => r.status === 'pending')
    const row =
      pending ?? live.find((r) => r.status === 'exported') ?? live.at(-1)
    const held = !row || row.status === 'void' || guest.status !== 'confirmed'
    return [
      {
        guestId: guest.id,
        stayId: stay.id,
        apartmentId: blocker
          ? (blocker.apartmentId ?? stay.apartmentId)
          : (row?.apartmentId ?? stay.apartmentId),
        arrivalOn:
          pending?.snapshot?.arrivalOn ?? guest.arrivalOn ?? stay.arrivalOn,
        position: guest.position,
        reason: blocker?.kind ?? null,
        state: blocker ? 'blocked' : held ? 'held' : row.status,
        registrationId: blocker ? null : (pending?.id ?? null),
      },
    ]
  })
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
    const existingRows = await listStayRegistrations(tx, inputs.stay.id)
    const plan = planRegistrationRows({
      stay: inputs.stay,
      guests: inputs.guests.map(toPlanGuest),
      apartments,
      existingRows,
      hashKey: deps.hashKey,
    })
    if (plan.toAdd.length === 0 && plan.toVoid.length === 0) {
      const { record } = inputs
      const review = deps.estiReminderTime
        ? estiGuestReview(record, inputs.guests, existingRows, {
            now: deps.now(),
            stayTimes: deps.stayTimes,
            reminderTime: deps.estiReminderTime,
          })
        : null
      return {
        ...(review ? { review } : {}),
        stayId: record.id,
        shortId: record.shortId,
        apartmentId: record.apartmentId,
        arrivalOn: record.arrivalOn,
        ...total,
        guests: settledGuests(inputs, existingRows, plan.blockers),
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
