// When a failed Beds24 pull is worth an urgent `sync_failing` alert: only once pulls keep failing. A single failure
// is usually self-healing (a Beds24 5xx or 429, a lost race on one stay, a statement timeout) and the next pull fixes
// it, so paging the owner for each one would be noise. "Keeps failing" means two 15-minute pulls missed: the last
// successful pull (`job.pull-bookings.last_success`) is 30 minutes old, or, when there never was one, the first
// failure (kept under `pull.first_failure_at`; once a success exists it is no longer read) is.
import { z } from 'zod'
import type { AppDb } from '#/platform/db/client'
import {
  readStateEntry,
  writeStateValue,
} from '#/platform/state/integration-state'
import { jobLastSuccessKey } from '../run-alert-checks'

/** Two missed 15-minute pulls. */
export const SYNC_FAILING_AFTER_MINUTES = 30
/**
 * A run starts a little off its schedule, so the second missed pull can measure just under 30 minutes since the last
 * success; without this allowance the alert would often wait a third pull.
 */
const SCHEDULE_SLACK_MINUTES = 2
const MS_PER_MINUTE = 60_000

/** `{ at: ISO instant }`: when the current run of failed pulls began (there is no success to count from). */
export const PULL_FIRST_FAILURE_KEY = 'pull.first_failure_at'

const atSchema = z.object({ at: z.iso.datetime() })

const isLongAgo = (since: Date, now: Date): boolean =>
  now.getTime() - since.getTime() >=
  (SYNC_FAILING_AFTER_MINUTES - SCHEDULE_SLACK_MINUTES) * MS_PER_MINUTE

/**
 * Call after a failed pull: true when the failure has lasted long enough to alert. With no success on record the
 * first failure's time is stored (once), so the clock starts there.
 */
export async function pullFailureIsLasting(
  db: AppDb,
  now: Date,
): Promise<boolean> {
  const success = await readStateEntry(
    db,
    jobLastSuccessKey('pull-bookings'),
    atSchema,
  )
  if (success.kind === 'found')
    return isLongAgo(new Date(success.value.at), now)
  const first = await readStateEntry(db, PULL_FIRST_FAILURE_KEY, atSchema)
  if (first.kind === 'found') return isLongAgo(new Date(first.value.at), now)
  await writeStateValue(db, PULL_FIRST_FAILURE_KEY, { at: now.toISOString() })
  return false
}
