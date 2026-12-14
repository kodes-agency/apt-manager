// The owner's stay marks and time overrides on the stay page: "did not arrive" (set / undo), "left early" (set /
// undo) and the check-in / check-out override (decision 100; set / clear). Each runs in one transaction under the
// stay's link lock: the stays repo change, then the link expiry step (a late check-out moves it), then the audit row.
// Door codes follow on the next reconcile run. The lock waits at most 5 s: a lock still held then
// (a Beds24 write in flight) answers `busy` and changes nothing. Undoing "did not arrive" also takes the stay's
// check-in lock, as it may reopen a stay the purge already cleared.
import { recordAudit } from '#/modules/audit/index.server'
import type { AuditEntry } from '#/modules/audit/index.server'
import { lockStayLinks } from '#/modules/guest-links/index.server'
import {
  clearLeftEarly,
  clearOwnerNoShow,
  clearTimeOverride,
  getStayRecord,
  markLeftEarly,
  markNoShow,
  setTimeOverride,
} from '#/modules/stays/index.server'
import { overrideKeepsBookedDays } from '#/modules/stays'
import type { StayRecord, StayTimeSettings, StayTimes } from '#/modules/stays'
import type { FieldCipher } from '#/platform/crypto/field-encryption'
import type { AppDb } from '#/platform/db/client'
import { isLockTimeout } from '#/platform/db/lock-timeout'
import { logInfo } from '#/platform/log'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { lockStayCheckIn } from './check-in-support'
import { stayForLink, syncLinkExpiry } from './link-support'
import { reopenPurgedStay } from './reopen-purged-stay'

export interface StayOwnerActionDeps {
  readonly db: AppDb
  readonly cipher: FieldCipher
  readonly now: () => Date
  readonly settings: {
    /** `links.grace_days`. */
    readonly graceDays: number
    /** `stay.check_in_time`, `stay.check_out_time`. */
    readonly stayTimes: StayTimeSettings
  }
  /** How long to wait for the stay's link lock (default LOCK_WAIT_MS, 5 s); tests shorten it. */
  readonly lockWaitMs?: number
}

export interface OwnerActionDone {
  /** The stay's link got a new expiry. */
  readonly expiryMoved: boolean
}

/** The change, given the stay as it was before it (read under the lock). */
type Action<TError> = (
  tx: AppDb,
  before: StayRecord,
) => Promise<Result<void, TError>>
/** The audit row of a change, from the stay as it was before it (read under the lock); null: nothing to audit. */
type AuditOf = (before: StayRecord) => AuditEntry | null

/** The stay's lock was not free within 5 s. */
export type Busy = 'busy'

/** Lock, change, expiry step, audit: all or nothing. A refused change writes nothing. */
async function ownerAction<TError extends string>(
  name: string,
  stayId: string,
  deps: StayOwnerActionDeps,
  change: Action<TError>,
  audit: AuditOf,
): Promise<Result<OwnerActionDone, TError | 'not_found' | Busy>> {
  let result: Result<OwnerActionDone, TError | 'not_found' | Busy>
  try {
    result = await deps.db.transaction(
      async (tx): Promise<Result<OwnerActionDone, TError | 'not_found'>> => {
        await lockStayLinks(tx, stayId, deps.lockWaitMs)
        const before = await getStayRecord(tx, deps.cipher, stayId)
        if (before === null) return err('not_found')
        const changed = await change(tx, before)
        if (!changed.ok) return changed
        const record = await getStayRecord(tx, deps.cipher, stayId)
        if (record === null) return err('not_found')
        const stay = stayForLink(record, deps.settings.stayTimes)
        const expiryMoved = await syncLinkExpiry(
          tx,
          stay,
          deps.settings.graceDays,
        )
        const entry = audit(before)
        if (entry !== null) await recordAudit(tx, entry)
        return ok({ expiryMoved })
      },
    )
  } catch (error) {
    if (!isLockTimeout(error)) throw error
    result = err('busy')
  }
  logInfo('stay_owner_action', {
    stayId,
    action: name,
    result: result.ok ? 'done' : result.error,
  })
  return result
}

const stayAudit = (
  stayId: string,
  entry:
    | {
        readonly action: 'stay_marked_no_show'
        readonly details: Record<string, never>
      }
    | {
        readonly action: 'stay_left_early'
        readonly details: { readonly leftEarlyOn: string }
      }
    | {
        readonly action: 'stay_times_overridden' | 'stay_times_override_cleared'
        readonly details: { readonly fields: Array<'check_in' | 'check_out'> }
      }
    | {
        readonly action: 'stay_no_show_cleared' | 'stay_left_early_cleared'
        readonly details: Record<string, never>
      },
): AuditEntry => ({
  actor: 'owner',
  subjectType: 'stay',
  subjectId: stayId,
  ...entry,
})

/** "Did not arrive": the owner's mark (Beds24 no longer clears it, decision 112). */
export function markStayNoShow(
  stayId: string,
  deps: StayOwnerActionDeps,
): Promise<Result<OwnerActionDone, 'not_found' | Busy>> {
  return ownerAction(
    'no_show_marked',
    stayId,
    deps,
    (tx) => markNoShow(tx, stayId, deps.now()),
    () => stayAudit(stayId, { action: 'stay_marked_no_show', details: {} }),
  )
}

/**
 * Undo the owner's "did not arrive". A no-show Beds24 set is Beds24's to clear (`not_owner_mark`). A stay the purge
 * already cleared as a no-show (decision 102) is reopened as a reinstatement is (decision 159): the guest who did
 * arrive checks in again. The check-in lock comes after the link lock and before the stay row is written, the order
 * the Beds24 apply keeps too; the purge may commit just before it, which the reopen's own condition sees.
 */
export function clearStayNoShow(
  stayId: string,
  deps: StayOwnerActionDeps,
): Promise<Result<OwnerActionDone, 'not_found' | 'not_owner_mark' | Busy>> {
  return ownerAction(
    'no_show_cleared',
    stayId,
    deps,
    async (tx, before) => {
      await lockStayCheckIn(tx, stayId, deps.lockWaitMs)
      const cleared = await clearOwnerNoShow(tx, stayId)
      if (cleared.ok && before.status !== 'cancelled') {
        await reopenPurgedStay(tx, stayId)
      }
      return cleared
    },
    () => stayAudit(stayId, { action: 'stay_no_show_cleared', details: {} }),
  )
}

/** "Left early" on `day` (Sofia calendar day, from arrival to departure). */
export function markStayLeftEarly(
  stayId: string,
  day: string,
  deps: StayOwnerActionDeps,
): Promise<Result<OwnerActionDone, 'not_found' | 'invalid_day' | Busy>> {
  return ownerAction(
    'left_early_marked',
    stayId,
    deps,
    (tx) => markLeftEarly(tx, stayId, day),
    () =>
      stayAudit(stayId, {
        action: 'stay_left_early',
        details: { leftEarlyOn: day },
      }),
  )
}

export function clearStayLeftEarly(
  stayId: string,
  deps: StayOwnerActionDeps,
): Promise<Result<OwnerActionDone, 'not_found' | Busy>> {
  return ownerAction(
    'left_early_cleared',
    stayId,
    deps,
    (tx) => clearLeftEarly(tx, stayId),
    (before) =>
      before.leftEarlyOn === null
        ? null
        : stayAudit(stayId, { action: 'stay_left_early_cleared', details: {} }),
  )
}

function overriddenFields(times: StayTimes): Array<'check_in' | 'check_out'> {
  return [
    ...(times.checkInAt === null ? [] : ['check_in' as const]),
    ...(times.checkOutAt === null ? [] : ['check_out' as const]),
  ]
}

/**
 * Early check-in / late check-out (decision 100): instants for this stay; a side left null keeps the settings time.
 * Each instant stays on its booked Sofia day (`not_booked_day` otherwise): only the time moves. The link expiry step
 * still runs, so a check-out later than the grace day would move the expiry with it.
 */
export function setStayTimeOverride(
  stayId: string,
  times: StayTimes,
  deps: StayOwnerActionDeps,
): Promise<
  Result<
    OwnerActionDone,
    'not_found' | 'invalid_times' | 'not_booked_day' | Busy
  >
> {
  const fields = overriddenFields(times)
  return ownerAction(
    'times_overridden',
    stayId,
    deps,
    async (tx, before) =>
      overrideKeepsBookedDays(times, before)
        ? setTimeOverride(tx, stayId, times)
        : err('not_booked_day' as const),
    // Both null is refused by setTimeOverride before the audit row is written.
    () =>
      fields.length === 0
        ? null
        : stayAudit(stayId, {
            action: 'stay_times_overridden',
            details: { fields },
          }),
  )
}

/** The sides an override held before it was cleared (a side left to the settings time is stored as null). */
function overriddenFieldsOf(
  before: StayRecord,
): Array<'check_in' | 'check_out'> {
  return before.timesOverridden
    ? overriddenFields({
        checkInAt: before.checkInAt,
        checkOutAt: before.checkOutAt,
      })
    : []
}

/** Back to the settings times on the booked days (audited with the sides that went back); the link expiry follows. */
export function clearStayTimeOverride(
  stayId: string,
  deps: StayOwnerActionDeps,
): Promise<Result<OwnerActionDone, 'not_found' | Busy>> {
  return ownerAction(
    'times_override_cleared',
    stayId,
    deps,
    (tx) => clearTimeOverride(tx, stayId, deps.settings.stayTimes),
    (before) => {
      const fields = overriddenFieldsOf(before)
      return fields.length === 0
        ? null
        : stayAudit(stayId, {
            action: 'stay_times_override_cleared',
            details: { fields },
          })
    },
  )
}
