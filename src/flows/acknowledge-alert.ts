// The owner's "acknowledge" on an alert (architecture 7.5, decision 84): stops the repeats of a "way in" alert (mode 1;
// mode 2 keeps repeating until resolved). The acknowledgement and its audit row are written in one transaction; a
// second tap keeps the first time and writes no second audit row.
import { acknowledgeAlert } from '#/modules/alerts/index.server'
import type { Alert } from '#/modules/alerts/index.server'
import { recordAudit } from '#/modules/audit/index.server'
import type { AppDb } from '#/platform/db/client'
import { isRowId } from '#/shared/ids'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'

export interface AcknowledgeAlertDeps {
  readonly db: AppDb
  readonly now: () => Date
}

/** `not_found`: no such alert, or it is already resolved (nothing left to acknowledge). */
export type AcknowledgeAlertError = 'not_found'

export async function acknowledgeAlertByOwner(
  alertId: string,
  deps: AcknowledgeAlertDeps,
): Promise<Result<Alert, AcknowledgeAlertError>> {
  if (!isRowId(alertId)) return err('not_found')
  const now = deps.now()
  const acknowledged = await deps.db.transaction(async (tx) => {
    const updated = await acknowledgeAlert(tx, alertId, now)
    if (updated === null) return null
    const isFirstTap = updated.acknowledgedAt?.getTime() === now.getTime()
    if (isFirstTap) {
      await recordAudit(tx, {
        actor: 'owner',
        action: 'alert_acknowledged',
        subjectType: 'alert',
        subjectId: alertId,
        details: { alertId },
      })
    }
    return updated
  })
  return acknowledged === null ? err('not_found') : ok(acknowledged)
}
