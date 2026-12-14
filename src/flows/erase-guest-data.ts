// "Erase guest data now" in the stay detail (decision 101, architecture 7.6, data-model.md "Retention"). The owner's
// answer to an erasure request:
// - During retention only the fields the ЕСТИ register duty requires are kept; the rest is erased: the house-rules
//   record (`house_rules_version`, `house_rules_accepted_at`) and the problem-report texts and owner notes (no photos
//   exist yet). Guest identities, the lead name and the row hashes stay.
// - When the stay is already past its retention (or a cancelled/no-show stay with nothing reported is past its grace,
//   decision 102) nothing needs keeping, so the stay is purged in full now rather than at the next daily run.
// Always one `guest_data_erased` audit row (scope owner_request, guestCount = identities erased). Logs ids and counts.
import { recordAudit } from '#/modules/audit/index.server'
import { clearHouseRulesRecord } from '#/modules/check-in/index.server'
import { eraseStayReportTexts } from '#/modules/problems/index.server'
import { getStayRecord } from '#/modules/stays/index.server'
import type { FieldCipher } from '#/platform/crypto/field-encryption'
import type { AppDb } from '#/platform/db/client'
import { logInfo } from '#/platform/log'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { busyOnLockTimeout, lockStayCheckIn } from './check-in-support'
import { purgeStayPersonal, stayPurgeReasonFor } from './purge-expired'
import type { RetentionSettings } from './purge-expired'

export interface EraseGuestDataDeps {
  readonly db: AppDb
  readonly cipher: FieldCipher
  readonly now: () => Date
  readonly retention: Pick<RetentionSettings, 'idDays' | 'cancelledGraceDays'>
  /** How long to wait for the stay's check-in lock (default LOCK_WAIT_MS, 5 s); then the answer is `busy`. */
  readonly lockWaitMs?: number
}

export interface EraseSummary {
  /** `during_retention`: ID fields kept for the register duty; `after_retention`: everything personal erased. */
  readonly stage: 'during_retention' | 'after_retention'
  readonly houseRulesCleared: number
  readonly guestsErased: number
  readonly rowHashesCleared: number
  /** Problem reports whose text (and owner note) was cleared now. */
  readonly problemReportsCleared: number
}

async function eraseInTx(
  tx: AppDb,
  stayId: string,
  deps: EraseGuestDataDeps,
  now: Date,
): Promise<Result<EraseSummary, 'stay_not_found'>> {
  await lockStayCheckIn(tx, stayId, deps.lockWaitMs)
  const stay = await getStayRecord(tx, deps.cipher, stayId)
  if (stay === null) return err('stay_not_found')
  const reason = await stayPurgeReasonFor(tx, stay, deps.retention, now)
  const summary: EraseSummary =
    reason === null
      ? {
          stage: 'during_retention',
          houseRulesCleared: await clearHouseRulesRecord(tx, stay.id),
          guestsErased: 0,
          rowHashesCleared: 0,
          problemReportsCleared: await eraseStayReportTexts(tx, stay.id, now),
        }
      : await purgedSummary(tx, stay.id, now)
  await recordAudit(tx, {
    actor: 'owner',
    action: 'guest_data_erased',
    subjectType: 'stay',
    subjectId: stay.id,
    details: { scope: 'owner_request', guestCount: summary.guestsErased },
  })
  return ok(summary)
}

async function purgedSummary(
  tx: AppDb,
  stayId: string,
  now: Date,
): Promise<EraseSummary> {
  const counts = await purgeStayPersonal(tx, stayId, now)
  return {
    stage: 'after_retention',
    houseRulesCleared: counts.houseRulesCleared,
    guestsErased: counts.guestsPurged,
    rowHashesCleared: counts.rowHashesCleared,
    problemReportsCleared: await eraseStayReportTexts(tx, stayId, now),
  }
}

export async function eraseGuestData(
  input: { readonly stayId: string },
  deps: EraseGuestDataDeps,
): Promise<Result<EraseSummary, 'stay_not_found' | 'busy'>> {
  const now = deps.now()
  const result = await busyOnLockTimeout<
    EraseSummary,
    'stay_not_found' | 'busy'
  >({ action: 'erase_guest_data', stayId: input.stayId }, 'busy', () =>
    deps.db.transaction((tx) => eraseInTx(tx, input.stayId, deps, now)),
  )
  if (result.ok) {
    logInfo('guest_data_erased', {
      stayId: input.stayId,
      stage: result.value.stage,
      guests: result.value.guestsErased,
    })
  }
  return result
}
