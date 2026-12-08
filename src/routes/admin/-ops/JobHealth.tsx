// Job health in the admin header: one line saying whether every watched job is on time, and the list under it
// (each job's last success, stale ones marked in words as well as colour).
import { formatSofiaDateTime } from '#/ui'
import type { JobHealthItem } from '#/server/admin/layout-work'

function lastLine(job: JobHealthItem): string {
  if (job.lastSuccessAt === null) {
    return job.state === 'waiting'
      ? 'not yet'
      : job.minutesSince === null
        ? 'unreadable'
        : `no run in ${job.minutesSince} min`
  }
  return formatSofiaDateTime(new Date(job.lastSuccessAt), 'en')
}

export function JobHealth({
  jobs,
  staleJobs,
}: {
  readonly jobs: readonly JobHealthItem[]
  readonly staleJobs: number
}) {
  const summary =
    staleJobs === 0
      ? 'Jobs on time'
      : `${staleJobs} ${staleJobs === 1 ? 'job' : 'jobs'} stale`
  return (
    <details className="ops-health" data-stale={staleJobs > 0 ? '' : undefined}>
      <summary>{summary}</summary>
      <ul className="ops-health__list" aria-label="Last success of each job">
        {jobs.map((job) => (
          <li key={job.job} className="ops-health__item" data-state={job.state}>
            <span>
              {job.label}
              {job.state === 'stale' ? ' (stale)' : ''}
            </span>
            <span>{lastLine(job)}</span>
          </li>
        ))}
      </ul>
    </details>
  )
}
