// One run of a scheduled job (P0.4 check 3): take the job's lease, do the work, log the outcome, release the lease.
// A run that finds the lease held is skipped, so two runs of the same job never overlap, even across containers.
import { randomUUID } from 'node:crypto'
import type { LogFields } from '#/platform/log'

/**
 * Longer than any run should take; a run that dies holds the lease this long at most. There is no renewal: a run
 * still going after this long can overlap the next one, so a phase 1 job that may run longer needs renewal or its
 * own lease length.
 */
export const LEASE_SECONDS = 10 * 60

export interface JobLease {
  /** True if this holder now has the lease; false while another holder's lease has not expired. */
  take: (name: string, holder: string, ttlSeconds: number) => Promise<boolean>
  /** Releases the lease if this holder still has it. */
  release: (name: string, holder: string) => Promise<void>
}

export interface JobLog {
  info: (event: string, fields: LogFields) => void
  error: (event: string, error: unknown, fields: LogFields) => void
}

export interface JobDeps {
  readonly lease: JobLease
  readonly log: JobLog
  readonly newHolder?: () => string
}

export type JobOutcome =
  | { readonly status: 'done'; readonly ms: number }
  | { readonly status: 'skipped' }
  | { readonly status: 'failed' }

export async function runJob(
  name: string,
  work: () => Promise<void>,
  deps: JobDeps,
): Promise<JobOutcome> {
  const { lease, log } = deps
  const holder = (deps.newHolder ?? randomUUID)()
  const fields = { job: name }

  let isTaken: boolean
  try {
    isTaken = await lease.take(name, holder, LEASE_SECONDS)
  } catch (error: unknown) {
    log.error('job_lease_failed', error, fields)
    return { status: 'failed' }
  }
  if (!isTaken) {
    log.info('job_skipped', {
      ...fields,
      reason: 'previous run still holds the lease',
    })
    return { status: 'skipped' }
  }

  const startedAt = performance.now()
  const elapsed = () => Math.round(performance.now() - startedAt)
  let outcome: JobOutcome
  try {
    await work()
    outcome = { status: 'done', ms: elapsed() }
    log.info('job_done', { ...fields, ms: outcome.ms })
  } catch (error: unknown) {
    outcome = { status: 'failed' }
    log.error('job_failed', error, { ...fields, ms: elapsed() })
  }

  try {
    await lease.release(name, holder)
  } catch (error: unknown) {
    log.error('job_lease_release_failed', error, fields)
  }
  return outcome
}
