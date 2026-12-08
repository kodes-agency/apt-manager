// "Change the lockbox code" (product spec 3.7: every guest who sees the lockbox code knows it afterwards; owner
// question 11, provisional: a normal email alert). Once a stay that saw the lockbox fallback (`stay.fallback_shown_at`)
// is past its departure day (Sofia, the same day rule as the departure clean-up), `lockbox_code_change` is raised once
// for it. An event: no check resolves it and the departure clean-up leaves it open (resolve-alert.ts); the owner
// resolves it after changing the code. "Once" is judged on every alert row of the kind, resolved ones included, so a
// resolved alert is never raised again. Run by the 5-minute alert checks.
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { AppDb } from '#/platform/db/client'
import { logInfo } from '#/platform/log'
import { addDays, sofiaDateOf } from '#/shared/sofia-time'
import { raiseAlertsFrom } from './raise-alerts'
import type {
  LockboxCodeChangeFact,
  RaiseAlertsDeps,
  RaiseAlertsResult,
} from './raise-alerts'

/**
 * Only stays that left at most this many days ago. Keeps the go-live backlog (stays that saw the lockbox before the
 * app watched it) out, and stays well inside the 90 days resolved alerts are kept, which "once" relies on.
 */
export const LOCKBOX_CHANGE_LOOKBACK_DAYS = 14

const idRow = z.object({ id: z.string() })
const countRow = z.object({ count: z.coerce.number() })

/** Departed stays (yesterday or earlier, within the lookback) that saw the lockbox and never had this alert. */
async function staysToAlert(db: AppDb, now: Date): Promise<readonly string[]> {
  const today = sofiaDateOf(now)
  const from = addDays(today, -LOCKBOX_CHANGE_LOOKBACK_DAYS)
  const found = await db.execute(sql`
    select s.id from stay s
    where s.fallback_shown_at is not null
      and s.departure_on < ${today}::date and s.departure_on >= ${from}::date
      and not exists (
        select 1 from alert al
        where al.kind = 'lockbox_code_change' and al.subject_type = 'stay' and al.subject_id = s.id)
    order by s.departure_on, s.id`)
  return found.rows.map((raw) => idRow.parse(raw).id)
}

/**
 * Review WR-4: how many departed stays saw the lockbox and never had this alert because they left before the
 * lookback (the go-live backlog, or a downtime longer than the lookback). Logged as a count only, when not zero and changed since the last line.
 */
/** The count this process logged last, so an unchanged backlog is logged once rather than on every 5-minute run. */
let lastLoggedSkipped = 0

async function logSkippedByLookback(db: AppDb, now: Date): Promise<void> {
  const from = addDays(sofiaDateOf(now), -LOCKBOX_CHANGE_LOOKBACK_DAYS)
  const found = await db.execute(sql`
    select count(*) as count from stay s
    where s.fallback_shown_at is not null and s.departure_on < ${from}::date
      and not exists (
        select 1 from alert al
        where al.kind = 'lockbox_code_change' and al.subject_type = 'stay' and al.subject_id = s.id)`)
  const { count } = countRow.parse(found.rows[0] ?? { count: 0 })
  if (count > 0 && count !== lastLoggedSkipped) {
    logInfo('lockbox_change_skipped_by_lookback', {
      count,
      lookbackDays: LOCKBOX_CHANGE_LOOKBACK_DAYS,
    })
  }
  lastLoggedSkipped = count
}

export async function raiseLockboxChangeAlerts(
  deps: RaiseAlertsDeps,
): Promise<RaiseAlertsResult> {
  await logSkippedByLookback(deps.db, deps.now())
  const stayIds = await staysToAlert(deps.db, deps.now())
  const facts = stayIds.map((stayId): LockboxCodeChangeFact => ({
    kind: 'lockbox_code_change',
    stayId,
  }))
  return raiseAlertsFrom('lockbox', facts, deps)
}
