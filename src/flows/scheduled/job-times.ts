// The times runJob needs for each scheduled job: its deadline, how often it runs, and when job health would call it
// stale. The lease length follows from them (leaseSecondsFor in src/platform/jobs/run-job.ts). Job health uses the
// owner's `jobs.monitor_grace_minutes`; the lease is fixed when the run starts, so it is planned on the default grace.
// A smaller grace makes job_stale fire sooner after any missed run, lease or not.
import type { JobName } from '#/modules/alerts'
import { defaultFor } from '#/modules/settings'
import type { JobTimes } from '#/platform/jobs/run-job'
import { JOB_INTERVAL_MINUTES } from '../run-alert-checks'

const MS_PER_MINUTE = 60_000

export function scheduledJobTimes(job: JobName, deadlineMs: number): JobTimes {
  const intervalMs = JOB_INTERVAL_MINUTES[job] * MS_PER_MINUTE
  const graceMs = defaultFor('jobs.monitor_grace_minutes') * MS_PER_MINUTE
  return { deadlineMs, intervalMs, staleAfterMs: intervalMs + graceMs }
}
