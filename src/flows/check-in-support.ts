// Shared by the check-in flows (submit-check-in, admin-guests): the per-stay lock, the stay gate, the guests' own-date
// check, the validation context, what a guest looks like to a caller, and completing the check-in when it is ready.
// No personal value is logged, audited or put in an error here.
import { recordAudit } from '#/modules/audit/index.server'
import { evaluateCheckIn } from '#/modules/check-in'
import {
  listGuests,
  markCheckInCompleted,
} from '#/modules/check-in/index.server'
import type {
  CheckInRecord,
  GuestRecord,
} from '#/modules/check-in/index.server'
import type {
  CompletionBlocker,
  FieldError,
  GuestEntryMethod,
  GuestStatus,
  ValidationContext,
} from '#/modules/check-in'
import { getStayRecord } from '#/modules/stays/index.server'
import type { StayRecord } from '#/modules/stays'
import type { FieldCipher } from '#/platform/crypto/field-encryption'
import type { AppDb } from '#/platform/db/client'
import {
  isLockTimeout,
  lockNamedXact,
  withLockTimeout,
} from '#/platform/db/lock-timeout'
import { logInfo } from '#/platform/log'
import type { CitizenshipGroup } from '#/shared/countries'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { isCalendarDay, sofiaDateOf } from '#/shared/sofia-time'

/**
 * Abuse guard for a guest link: the apartments sleep a handful, so more rows than this on one stay is not a real
 * party (assumption; a different count than booked is only a warning, product spec 3.2).
 */
export const MAX_GUESTS_PER_STAY = 20

export type StayGateError = 'stay_not_found' | 'not_booked' | 'stay_purged'

/**
 * Serialises the check-in writes of one stay (two phones adding the lead guest at once, the owner editing while the
 * guest submits). A transaction-scoped advisory lock, namespaced to check-ins; call it first inside the transaction.
 * The wait is bounded (a lock timeout, `isLockTimeout`, instead of waiting for ever): LOCK_WAIT_MS, or `waitMs` when
 * given (tests). The check-in repo has no lock of its own yet (reported gap).
 */
export async function lockStayCheckIn(
  tx: AppDb,
  stayId: string,
  waitMs?: number,
): Promise<void> {
  if (waitMs !== undefined) await withLockTimeout(tx, waitMs)
  await lockNamedXact(tx, `check_in:${stayId}`)
}

/**
 * Runs an owner's check-in write; when the stay's check-in lock stayed taken past its wait (another write of that
 * stay in flight), the answer is `busy`, which the stay page puts as "try again in a moment", instead of an error.
 */
export async function busyOnLockTimeout<T, TError>(
  log: { readonly action: string; readonly stayId: string },
  busy: TError,
  write: () => Promise<Result<T, TError>>,
): Promise<Result<T, TError>> {
  try {
    return await write()
  } catch (error: unknown) {
    if (!isLockTimeout(error)) throw error
    logInfo('check_in_busy', log)
    return err(busy)
  }
}

/**
 * The stay, if it can still take check-in data: it exists, is not purged, and (for the guest side) is booked. A stay
 * the owner marked "did not arrive" is not booked, like a cancelled one (the guest home shows it the same way).
 */
export async function openStay(
  tx: AppDb,
  cipher: FieldCipher,
  stayId: string,
  options: { readonly requireBooked: boolean },
): Promise<Result<StayRecord, StayGateError>> {
  const stay = await getStayRecord(tx, cipher, stayId)
  if (stay === null) return err('stay_not_found')
  if (stay.purgedAt !== null) return err('stay_purged')
  if (
    options.requireBooked &&
    (stay.status !== 'confirmed' ||
      stay.noShowAt !== null ||
      stay.estiPortalConfirmedAt != null)
  )
    return err('not_booked')
  return ok(stay)
}

export interface OwnDatesInput {
  /** The guest's own arrival day (decision 81); absent or null = the stay's. */
  readonly arrivalOn?: string | null
  readonly departureOn?: string | null
}

/** A given own date that is not a real calendar day cannot even be stored (the column is a date). */
export function ownDateIssues(input: OwnDatesInput): readonly FieldError[] {
  const fields = ['arrivalOn', 'departureOn'] as const
  return fields.flatMap((field) => {
    const value = input[field] ?? null
    return value === null || isCalendarDay(value)
      ? []
      : [{ field, code: 'date_invalid' }]
  })
}

/** The rules' context for one guest: their effective arrival day, today in Sofia, and the stay's dates. */
export function validationContext(
  stay: Pick<StayRecord, 'arrivalOn' | 'departureOn'>,
  own: OwnDatesInput,
  now: Date,
): ValidationContext {
  const ownDates = {
    arrivalOn: own.arrivalOn ?? null,
    departureOn: own.departureOn ?? null,
  }
  return {
    arrivalOn: ownDates.arrivalOn ?? stay.arrivalOn,
    today: sofiaDateOf(now),
    stayDates: { arrivalOn: stay.arrivalOn, departureOn: stay.departureOn },
    ownDates,
  }
}

/** A guest as the flows hand it back: readable columns only, never an identity value. */
export interface GuestStatusView {
  readonly id: string
  readonly position: number
  readonly isLead: boolean
  readonly status: GuestStatus
  readonly entryMethod: GuestEntryMethod
  readonly citizenshipGroup: CitizenshipGroup | null
  readonly isMinor: boolean
  readonly arrivalOn: string | null
  readonly departureOn: string | null
  readonly purged: boolean
}

export function guestStatusViewOf(record: GuestRecord): GuestStatusView {
  return {
    id: record.id,
    position: record.position,
    isLead: record.isLead,
    status: record.status,
    entryMethod: record.entryMethod,
    citizenshipGroup: record.citizenshipGroup,
    isMinor: record.isMinor,
    arrivalOn: record.arrivalOn,
    departureOn: record.departureOn,
    purged: record.purgedAt !== null,
  }
}

export interface CompletionOutcome {
  readonly status: CheckInRecord['status']
  readonly blockers: readonly CompletionBlocker[]
  /** True only for the call that completed it (and wrote the audit row). */
  readonly newlyCompleted: boolean
}

/**
 * Completes the check-in when evaluateCheckIn says it is ready (decisions 81, 89), with its audit row, inside the
 * caller's transaction. The door code follows from the reconciler; ЕСТИ rows from the export flow's planning.
 */
export async function completeIfReady(
  tx: AppDb,
  cipher: FieldCipher,
  checkIn: CheckInRecord,
  context: {
    readonly actor: 'guest' | 'owner'
    readonly currentHouseRulesVersion: number | null
    readonly now: Date
  },
): Promise<CompletionOutcome> {
  const guests = await listGuests(tx, cipher, checkIn.stayId)
  const result = evaluateCheckIn({
    actor: context.actor,
    status: checkIn.status,
    guests,
    houseRulesAcceptedVersion: checkIn.houseRulesVersion,
    currentHouseRulesVersion: context.currentHouseRulesVersion,
  })
  if (result.completedBy === null) {
    return {
      status: result.status,
      blockers: result.blockers,
      newlyCompleted: false,
    }
  }
  const marked = await markCheckInCompleted(tx, checkIn.id, {
    completedBy: result.completedBy,
    at: context.now,
  })
  if (marked) {
    await recordAudit(tx, {
      actor: result.completedBy,
      action: 'check_in_completed',
      subjectType: 'stay',
      subjectId: checkIn.stayId,
      details: {
        checkInId: checkIn.id,
        guestCount: guests.filter((g) => g.status === 'confirmed').length,
        ...(checkIn.houseRulesVersion === null
          ? {}
          : { houseRulesVersion: checkIn.houseRulesVersion }),
      },
    })
  }
  return { status: 'completed', blockers: [], newlyCompleted: marked }
}

/**
 * Why a new guest cannot be added to the stay, or null: the abuse cap, or a second lead guest. A purged guest row kept
 * only because an ЕСТИ row refers to it (a reinstated stay) is not a guest of the stay any more and does not count.
 */
export function newGuestRefusal(
  guests: readonly GuestRecord[],
  isLead: boolean,
): 'lead_exists' | 'too_many_guests' | null {
  const present = guests.filter((g) => g.purgedAt === null)
  if (present.length >= MAX_GUESTS_PER_STAY) return 'too_many_guests'
  return isLead && present.some((g) => g.isLead) ? 'lead_exists' : null
}
