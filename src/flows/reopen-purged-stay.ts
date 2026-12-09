// Reopening a stay the retention purge already cleared, shared by the Beds24 apply (a reinstatement, or a no-show
// Beds24 clears) and the owner's "undo did not arrive" (decision 159). Logs the stay id and counts only.
import { reopenPurgedCheckIn } from '#/modules/check-in/index.server'
import { registeredGuestIds } from '#/modules/registration/index.server'
import { clearStayPurge } from '#/modules/stays/index.server'
import type { AppDb } from '#/platform/db/client'
import { logInfo } from '#/platform/log'

/**
 * A purged stay that becomes a stay again (brought back from cancelled, or its no-show cleared) must take check-in
 * again. Clears `purged_at`, removes the purged guest rows (those an ЕСТИ row refers to stay as non-lead drafts) and
 * starts a completed check-in over, all in the caller's transaction. A stay that is not purged changes nothing: the
 * `purged_at is not null` condition is checked on the write, so a purge that committed after the caller's read is
 * still seen. The caller holds the stay's check-in lock, taken before it writes the stay row (the purge's order), so
 * no guest input or purge of this stay runs meanwhile.
 */
export async function reopenPurgedStay(
  tx: AppDb,
  stayId: string,
): Promise<void> {
  if (!(await clearStayPurge(tx, stayId))) return
  const reopened = await reopenPurgedCheckIn(
    tx,
    stayId,
    await registeredGuestIds(tx, stayId),
  )
  logInfo('stay_reopened_after_purge', { stayId, ...reopened })
}
