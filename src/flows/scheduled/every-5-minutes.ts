// The 5-minute schedule (P0.4 check 3). Phase 1 adds reconcile-access, write-back-links and run-alert-checks here;
// for now a run proves the schedule with one database round trip.
import { sql } from 'drizzle-orm'
import { getDb } from '#/platform/db/client'
import { createJobLease } from '#/platform/jobs/lease'
import { runJob } from '#/platform/jobs/run-job'
import type { JobOutcome } from '#/platform/jobs/run-job'
import { logError, logInfo } from '#/platform/log'

export const EVERY_5_MINUTES = 'every-5-minutes'

export function runEvery5Minutes(): Promise<JobOutcome> {
  const db = getDb()
  return runJob(
    EVERY_5_MINUTES,
    async () => {
      await db.execute(sql`select 1`)
    },
    { lease: createJobLease(db), log: { info: logInfo, error: logError } },
  )
}
