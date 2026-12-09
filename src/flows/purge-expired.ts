// The daily purge (architecture 7.6, data-model.md "Retention"; decisions 88, 92, 102). Each step runs on its own and
// reports counts; a failing step is logged and reported, and the others still run. A second run changes nothing.
// - stay personal data: for each stay due, in one transaction: guest identities (drafts included, decision 92) set
//   empty with `purged_at`, `registration.row_hash` and `esti_registration_id` cleared, the house-rules evidence
//   cleared, the Beds24 lead name cleared (also an unreadable one), the OTA reference and the owner's release note
//   cleared and `stay.purged_at` set; one `guest_data_erased` audit row (scope retention) per stay. Statuses, counts,
//   citizenship groups and minor flags stay. Due = check-out day + `retention.id_days` (Sofia days); a cancelled or no-show stay with nothing reported to
//   ЕСТИ goes `retention.cancelled_grace_days` after the cancellation or mark.
// - guest links 30 days after expiry, Beds24 events and the phase-0 webhook summaries after 30 days, resolved alerts
//   after 90 days, audit rows after 2 years (all assumptions in data-model.md, so constants here, not settings).
// - access PINs: cleared 7 days after the grant's end (assumption in data-model.md).
// - problem reports: text and owner note cleared (`purged_at` set, the row stays) once the stay's check-out day +
//   `retention.problem_days` (Sofia) has come. No photos yet (they come with the media module).
// Logs: step names, counts and stay ids only.
import { lt } from 'drizzle-orm'
import { purgeGrantPinsEndedBefore } from '#/modules/access/index.server'
import { purgeAuditBefore, recordAudit } from '#/modules/audit/index.server'
import {
  clearHouseRulesRecord,
  purgeStayGuestIdentities,
} from '#/modules/check-in/index.server'
import { purgeLinksExpiredBefore } from '#/modules/guest-links/index.server'
import { purgeReportTextsDepartedBy } from '#/modules/problems/index.server'
import { purgeResolvedAlertsBefore } from '#/modules/alerts/index.server'
import {
  clearRowHashesOfPurgedStays,
  hasReportedRegistrations,
  purgeRowHashes,
} from '#/modules/registration/index.server'
import {
  getStayRecordForUpdate,
  listStaysInWindow,
  purgeBeds24EventsBefore,
  purgeStayPersonalData,
} from '#/modules/stays/index.server'
import type { StayRecord } from '#/modules/stays'
import type { FieldCipher } from '#/platform/crypto/field-encryption'
import type { AppDb } from '#/platform/db/client'
import { beds24WebhookEvents } from '#/platform/db/schema'
import { logError, logInfo } from '#/platform/log'
import { addDays, compareDays, sofiaDateOf } from '#/shared/sofia-time'
import { lockStayCheckIn } from './check-in-support'

/** Assumptions in data-model.md "Retention" (not settings keys). */
export const LINK_KEEP_DAYS_AFTER_EXPIRY = 30
export const BEDS24_EVENT_KEEP_DAYS = 30
export const RESOLVED_ALERT_KEEP_DAYS = 90
export const AUDIT_KEEP_DAYS = 730
/** data-model.md Retention: a door PIN is kept until the grant's end plus 7 days (**assumption**). */
export const PIN_KEEP_DAYS_AFTER_END = 7

const MS_PER_DAY = 86_400_000
/** Every stay: the listing has no "due for purge" query yet (reported gap), so the flow filters. */
const ALL_STAYS = { fromDay: '2000-01-01', toDay: '2999-12-31' } as const

export interface RetentionSettings {
  /** `retention.id_days` (732 by default: two calendar years and the purge night, across a 29 February; decision 88). */
  readonly idDays: number
  /** `retention.cancelled_grace_days` (proposal 7; decision 102). */
  readonly cancelledGraceDays: number
  /** `retention.problem_days`: problem-report text is kept this many days after check-out. */
  readonly problemDays: number
}

export interface PurgeExpiredDeps {
  readonly db: AppDb
  readonly cipher: FieldCipher
  readonly now: () => Date
  readonly retention: RetentionSettings
}

export const PURGE_STEPS = [
  'audit_log',
  'stay_personal_data',
  'guest_links',
  'beds24_events',
  'webhook_summaries',
  'resolved_alerts',
  'problem_reports',
  'access_pins',
] as const
export type PurgeStep = (typeof PURGE_STEPS)[number]

export interface PurgeStepReport {
  readonly step: PurgeStep
  /** `failed`: the step threw, or (stay step) at least one stay failed; counts then show what was done. */
  readonly status: 'done' | 'failed'
  readonly counts: Readonly<Record<string, number>>
}
export interface PurgeExpiredResult {
  readonly steps: readonly PurgeStepReport[]
  /** The job treats a run with failed steps as failed (no `last_success`), after every step had its go. */
  readonly failedSteps: number
}

// --- When a stay is due ---------------------------------------------------------------------------------------

export type PurgeStayFacts = Pick<
  StayRecord,
  'status' | 'departureOn' | 'cancelledAt' | 'noShowAt'
>
export type PurgeReason = 'retention' | 'cancelled_grace'

/** When the stay ended without a stay: the earlier of its cancellation (while still cancelled) and its no-show mark. */
function endedWithoutStayAt(stay: PurgeStayFacts): Date | null {
  const times = [
    stay.status === 'cancelled' ? stay.cancelledAt : null,
    stay.noShowAt,
  ].filter((t): t is Date => t !== null)
  return times.length === 0
    ? null
    : new Date(Math.min(...times.map((t) => t.getTime())))
}

/** Whether `hasReportedRegistrations` matters for this stay (only the early purge of decision 102 asks). */
export function endedWithoutStay(stay: PurgeStayFacts): boolean {
  return endedWithoutStayAt(stay) !== null
}

/**
 * Why the stay's personal data is due now, or null. Retention counts whole Sofia days from the booked check-out day.
 * The early purge applies only when nothing of the stay reached ЕСТИ (`reported` false; decision 102).
 */
export function stayPurgeReason(
  stay: PurgeStayFacts,
  reported: boolean,
  retention: Pick<RetentionSettings, 'idDays' | 'cancelledGraceDays'>,
  now: Date,
): PurgeReason | null {
  const keptUntil = addDays(stay.departureOn, retention.idDays)
  if (compareDays(sofiaDateOf(now), keptUntil) >= 0) return 'retention'
  const ended = endedWithoutStayAt(stay)
  if (ended === null || reported) return null
  const graceEnd = ended.getTime() + retention.cancelledGraceDays * MS_PER_DAY
  return now.getTime() >= graceEnd ? 'cancelled_grace' : null
}

/** stayPurgeReason with the ЕСТИ check read only when it can matter. */
export async function stayPurgeReasonFor(
  db: AppDb,
  stay: StayRecord,
  retention: Pick<RetentionSettings, 'idDays' | 'cancelledGraceDays'>,
  now: Date,
): Promise<PurgeReason | null> {
  const reported = endedWithoutStay(stay)
    ? await hasReportedRegistrations(db, stay.id)
    : false
  return stayPurgeReason(stay, reported, retention, now)
}

// --- Purging one stay -----------------------------------------------------------------------------------------

export interface StayPurgeCounts {
  readonly guestsPurged: number
  readonly rowHashesCleared: number
  readonly houseRulesCleared: number
  /** True when the stay row changed (first purge, or a lead name written again since). */
  readonly stayChanged: boolean
}

/** Everything personal of one stay, inside the caller's transaction (also used by erase-guest-data). */
export async function purgeStayPersonal(
  tx: AppDb,
  stayId: string,
  at: Date,
): Promise<StayPurgeCounts> {
  await lockStayCheckIn(tx, stayId)
  return {
    guestsPurged: await purgeStayGuestIdentities(tx, stayId, at),
    rowHashesCleared: await purgeRowHashes(tx, stayId),
    houseRulesCleared: await clearHouseRulesRecord(tx, stayId),
    stayChanged: await purgeStayPersonalData(tx, stayId, at),
  }
}

interface StayStepTotals {
  readonly staysPurged: number
  readonly guestsPurged: number
  readonly rowHashesCleared: number
  readonly houseRulesCleared: number
  readonly failedStays: number
}
const NO_TOTALS: StayStepTotals = {
  staysPurged: 0,
  guestsPurged: 0,
  rowHashesCleared: 0,
  houseRulesCleared: 0,
  failedStays: 0,
}

/**
 * The listed record only picks the candidates. Inside the transaction, under the check-in lock that a reinstatement
 * and a no-show clear (the owner's or Beds24's) also take, the stay is read again with its row locked and judged
 * again: one reinstated or with its no-show cleared since the listing, or still being written, keeps its data. One
 * reinstated or with its no-show cleared after this point waits for the check-in lock and then reopens the purged
 * stay (decision 159); any other change after this point leaves it purged.
 */
async function purgeOneStay(
  deps: PurgeExpiredDeps,
  listed: StayRecord,
  now: Date,
): Promise<StayPurgeCounts | null> {
  const listedReason = await stayPurgeReasonFor(
    deps.db,
    listed,
    deps.retention,
    now,
  )
  if (listedReason === null) return null
  return deps.db.transaction(async (tx) => {
    await lockStayCheckIn(tx, listed.id)
    // The row lock, after the check-in lock (the same order as every other writer that takes both): a Beds24 change
    // other than a reinstatement or a no-show clear (new dates, a cancellation) takes no check-in lock, so without
    // it the change could commit between this read and the purge's own write to the row. `FOR NO KEY UPDATE` blocks
    // every such write but lets the ЕСТИ plan insert a row referring to the stay, so a plan that holds a registration
    // row the purge then waits for is not deadlocked; that new row is cleared by the sweep after the loop.
    const stay = await getStayRecordForUpdate(tx, deps.cipher, listed.id, {
      decryptName: false,
    })
    if (stay === null) return null
    const reason = await stayPurgeReasonFor(tx, stay, deps.retention, now)
    if (reason === null) return null
    const counts = await purgeStayPersonal(tx, stay.id, now)
    if (stay.purgedAt === null) {
      await recordAudit(tx, {
        actor: 'system',
        action: 'guest_data_erased',
        subjectType: 'stay',
        subjectId: stay.id,
        details: { scope: 'retention', guestCount: counts.guestsPurged },
      })
      logInfo('stay_purged', {
        stayId: stay.id,
        reason,
        guests: counts.guestsPurged,
      })
    }
    return counts
  })
}

function addCounts(
  totals: StayStepTotals,
  counts: StayPurgeCounts | null,
): StayStepTotals {
  if (counts === null) return totals
  return {
    ...totals,
    staysPurged: totals.staysPurged + 1,
    guestsPurged: totals.guestsPurged + counts.guestsPurged,
    rowHashesCleared: totals.rowHashesCleared + counts.rowHashesCleared,
    houseRulesCleared: totals.houseRulesCleared + counts.houseRulesCleared,
  }
}

/** One stay's failure is logged with its id and counted; the other stays still run. */
async function purgeStays(
  deps: PurgeExpiredDeps,
  now: Date,
): Promise<StayStepTotals> {
  // The purge never shows a name, so it does not decrypt one: it only needs to know whether a ciphertext is stored.
  const listed = await listStaysInWindow(deps.db, deps.cipher, ALL_STAYS, {
    decryptName: false,
  })
  if (!listed.ok) throw new Error('purge-expired: the stay window was refused')
  // Already purged stays are skipped, unless a lead name or OTA reference was written again since (a late Beds24
  // update). A stored name counts whether or not it can be read: the ciphertext is there to clear.
  const candidates = listed.value.filter(
    (s) => s.purgedAt === null || s.leadNameStored || s.otaReference !== null,
  )
  let totals = NO_TOTALS
  for (const stay of candidates) {
    try {
      totals = addCounts(totals, await purgeOneStay(deps, stay, now))
    } catch (error) {
      logError('purge_stay_failed', error, { stayId: stay.id })
      totals = { ...totals, failedStays: totals.failedStays + 1 }
    }
  }
  // A registration row inserted while its stay was being purged keeps its hash, and the loop does not come back to a
  // purged stay: one sweep over every purged stay clears what is left.
  const swept = await clearRowHashesOfPurgedStays(deps.db)
  return { ...totals, rowHashesCleared: totals.rowHashesCleared + swept }
}

// --- Steps ------------------------------------------------------------------------------------------------------

const daysBefore = (now: Date, days: number): Date =>
  new Date(now.getTime() - days * MS_PER_DAY)

async function runStep(
  step: PurgeStep,
  run: () => Promise<Readonly<Record<string, number>>>,
): Promise<PurgeStepReport> {
  try {
    const counts = await run()
    const failed =
      Object.hasOwn(counts, 'failedStays') && counts.failedStays > 0
    logInfo(failed ? 'purge_step_failed' : 'purge_step_done', {
      step,
      ...counts,
    })
    return { step, status: failed ? 'failed' : 'done', counts }
  } catch (error) {
    logError('purge_step_failed', error, { step })
    return { step, status: 'failed', counts: {} }
  }
}

/** The phase-0 webhook summaries (`beds24_webhook_event`, P0.2 diagnostics; dropped after P0.2): kept 30 days. */
async function purgeWebhookSummariesBefore(
  db: AppDb,
  cutoff: Date,
): Promise<number> {
  const removed = await db
    .delete(beds24WebhookEvents)
    .where(lt(beds24WebhookEvents.receivedAt, cutoff))
    .returning({ id: beds24WebhookEvents.id })
  return removed.length
}

const deleted = async (
  count: Promise<number>,
): Promise<{ deleted: number }> => ({
  deleted: await count,
})

export async function purgeExpired(
  deps: PurgeExpiredDeps,
): Promise<PurgeExpiredResult> {
  const now = deps.now()
  const { db } = deps
  // The audit purge runs first, so the rows this run writes are never inside its window (even with a skewed clock).
  const steps: readonly PurgeStepReport[] = [
    await runStep('audit_log', () =>
      deleted(purgeAuditBefore(db, daysBefore(now, AUDIT_KEEP_DAYS), now)),
    ),
    await runStep('stay_personal_data', async () => ({
      ...(await purgeStays(deps, now)),
    })),
    await runStep('guest_links', () =>
      deleted(
        purgeLinksExpiredBefore(
          db,
          daysBefore(now, LINK_KEEP_DAYS_AFTER_EXPIRY),
        ),
      ),
    ),
    await runStep('beds24_events', () =>
      deleted(
        purgeBeds24EventsBefore(db, daysBefore(now, BEDS24_EVENT_KEEP_DAYS)),
      ),
    ),
    await runStep('webhook_summaries', () =>
      deleted(
        purgeWebhookSummariesBefore(
          db,
          daysBefore(now, BEDS24_EVENT_KEEP_DAYS),
        ),
      ),
    ),
    await runStep('resolved_alerts', () =>
      deleted(
        purgeResolvedAlertsBefore(
          db,
          daysBefore(now, RESOLVED_ALERT_KEEP_DAYS),
        ),
      ),
    ),
    await runStep('problem_reports', async () => ({
      cleared: await purgeReportTextsDepartedBy(db, {
        departedOnOrBefore: addDays(
          sofiaDateOf(now),
          -deps.retention.problemDays,
        ),
        at: now,
      }),
    })),
    await runStep('access_pins', async () => ({
      cleared: await purgeGrantPinsEndedBefore(
        db,
        daysBefore(now, PIN_KEEP_DAYS_AFTER_END),
      ),
    })),
  ]
  const failedSteps = steps.filter((s) => s.status === 'failed').length
  logInfo('purge_expired_done', { failedSteps })
  return { steps, failedSteps }
}
