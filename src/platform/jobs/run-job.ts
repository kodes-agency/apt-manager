// One run of a scheduled job (P0.4 check 3): take the job's lease, do the work, log the outcome, release the lease.
// A run that finds the lease held is skipped, so two runs of the same job never overlap, even across containers.
// Every log line written during the run carries its run id (the lease holder id).
//
// A run that has not finished by its deadline (shorter than the job's interval) is reported failed, so the schedule
// in this process goes on: the scheduler skips every mark while a run is pending, and one promise that never settles
// (a half-open connection, a hung vendor call) would otherwise stop that schedule until a restart. The lease is NOT
// released then: the late run may still be working, and a released lease would let the next run start beside it.
// The next runs are skipped until the late run settles and releases its own lease, or the lease expires. How long the
// lease lasts is a trade-off per job (`leaseSecondsFor`): it should cover the next tick, so a late run that is still
// working is not overlapped, yet a run that was killed must not block so many ticks that job health raises a false
// `job_stale`. It is not renewed: a run that never settles (a hung promise) must not hold the job for ever, and every
// vendor call and statement has its own time limit.
import { randomUUID } from 'node:crypto'
import { runWithLogContext } from '#/platform/log'
import type { LogFields } from '#/platform/log'

/** The lease of one step run outside the schedule (src/flows/scheduled/run-now.ts); it takes seconds. */
export const LEASE_SECONDS = 10 * 60
/** A late run gets at least this long past its deadline, and a lease that must free a tick ends this long before it. */
const MARGIN_SECONDS = 60

export interface JobTimes {
  /** How long a run may take before it is reported failed. Shorter than the job's interval. */
  readonly deadlineMs: number
  /** How often the job is scheduled. */
  readonly intervalMs: number
  /** How long after the job's last success job health raises `job_stale` (the interval plus the monitor grace). */
  readonly staleAfterMs: number
}

/**
 * How long a run holds its job's lease. Two aims, for a run that starts on its tick:
 *   - a run that is killed (it never releases) blocks at most the next tick and never causes a false `job_stale`;
 *   - a run still working past its deadline is not overlapped by the next run.
 * The second needs the lease to cover the next tick, so a killed run then blocks it, and the success after it comes
 * three intervals (and a run) after the last one. When that still fits before `job_stale`, the lease lasts an interval
 * and a half: it covers the next tick and ends half an interval before the one after, whatever the clock jitter.
 * When it does not fit, no false alarm wins: the lease ends a minute before the next tick, so a killed run blocks
 * nothing, and a late run has until then to finish (never less than a minute past its deadline, never more than as
 * long again as its deadline); a run still working at the next tick is overlapped by it.
 */
export function leaseSecondsFor(times: JobTimes): number {
  const deadline = Math.ceil(times.deadlineMs / 1000)
  const interval = Math.floor(times.intervalMs / 1000)
  const mayBlockNextTick =
    3 * times.intervalMs + times.deadlineMs <= times.staleAfterMs
  if (mayBlockNextTick)
    return Math.max(deadline + MARGIN_SECONDS, Math.ceil(interval * 1.5))
  return Math.max(
    deadline + MARGIN_SECONDS,
    Math.min(2 * deadline + MARGIN_SECONDS, interval - MARGIN_SECONDS),
  )
}

export interface JobLease {
  /** True if this holder now has the lease; false while another holder's lease has not expired. */
  take: (name: string, holder: string, ttlSeconds: number) => Promise<boolean>
  /** Releases the lease if this holder still has it (a compare on the holder, so never another run's lease). */
  release: (name: string, holder: string) => Promise<void>
}

export interface JobLog {
  info: (event: string, fields: LogFields) => void
  error: (event: string, error: unknown, fields: LogFields) => void
}

/** A started deadline: `expired` resolves when it passes; `clear` stops it once the run is over. */
export interface DeadlineTimer {
  readonly expired: Promise<void>
  readonly clear: () => void
}

export interface JobDeps extends JobTimes {
  readonly lease: JobLease
  readonly log: JobLog
  readonly newHolder?: () => string
  /** Starts the deadline; tests pass one they end by hand. Default: a timer that does not keep the process alive. */
  readonly startDeadline?: (ms: number) => DeadlineTimer
}

export type JobOutcome =
  | { readonly status: 'done'; readonly ms: number }
  | { readonly status: 'skipped' }
  | { readonly status: 'failed' }

function startTimer(ms: number): DeadlineTimer {
  let timer: ReturnType<typeof setTimeout> | undefined
  const expired = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms)
    timer.unref()
  })
  return { expired, clear: () => clearTimeout(timer) }
}

/** The run's own end, never rejecting, so a run that ends after the deadline cannot become an unhandled rejection. */
type Settled =
  | { readonly kind: 'done' }
  | { readonly kind: 'failed'; readonly error: unknown }
  | { readonly kind: 'timed_out' }

class JobDeadlinePassed extends Error {
  override readonly name = 'JobDeadlinePassed'
}

async function release(
  name: string,
  holder: string,
  deps: JobDeps,
): Promise<void> {
  try {
    await deps.lease.release(name, holder)
  } catch (error: unknown) {
    deps.log.error('job_lease_release_failed', error, { job: name })
  }
}

/** After a timeout: when the late run does settle, log how it ended and release this run's own lease. */
function releaseWhenLateRunSettles(
  name: string,
  holder: string,
  settling: Promise<Settled>,
  elapsed: () => number,
  deps: JobDeps,
): void {
  void settling.then(async (settled) => {
    const fields = { job: name, ms: elapsed() }
    if (settled.kind === 'failed') {
      deps.log.error('job_late_settled', settled.error, {
        ...fields,
        outcome: 'failed',
      })
    } else {
      deps.log.info('job_late_settled', { ...fields, outcome: 'done' })
    }
    await release(name, holder, deps)
  })
}

async function runHeld(
  name: string,
  holder: string,
  work: () => Promise<void>,
  deps: JobDeps,
): Promise<JobOutcome> {
  const { log } = deps
  const fields = { job: name }
  const startedAt = performance.now()
  const elapsed = () => Math.round(performance.now() - startedAt)
  const settling: Promise<Settled> = Promise.resolve()
    .then(work)
    .then(
      (): Settled => ({ kind: 'done' }),
      (error: unknown): Settled => ({ kind: 'failed', error }),
    )
  const deadline = (deps.startDeadline ?? startTimer)(deps.deadlineMs)
  const settled = await Promise.race([
    settling,
    deadline.expired.then((): Settled => ({ kind: 'timed_out' })),
  ])
  deadline.clear()

  if (settled.kind === 'timed_out') {
    log.error('job_timed_out', new JobDeadlinePassed('deadline passed'), {
      ...fields,
      deadlineMs: deps.deadlineMs,
    })
    releaseWhenLateRunSettles(name, holder, settling, elapsed, deps)
    return { status: 'failed' }
  }
  const outcome: JobOutcome =
    settled.kind === 'done'
      ? { status: 'done', ms: elapsed() }
      : { status: 'failed' }
  if (settled.kind === 'done') {
    log.info('job_done', { ...fields, ms: elapsed() })
  } else {
    log.error('job_failed', settled.error, { ...fields, ms: elapsed() })
  }
  await release(name, holder, deps)
  return outcome
}

export function runJob(
  name: string,
  work: () => Promise<void>,
  deps: JobDeps,
): Promise<JobOutcome> {
  const holder = (deps.newHolder ?? randomUUID)()
  return runWithLogContext({ runId: holder }, async (): Promise<JobOutcome> => {
    const fields = { job: name }
    let isTaken: boolean
    try {
      isTaken = await deps.lease.take(name, holder, leaseSecondsFor(deps))
    } catch (error: unknown) {
      deps.log.error('job_lease_failed', error, fields)
      return { status: 'failed' }
    }
    if (!isTaken) {
      deps.log.info('job_skipped', {
        ...fields,
        reason: 'previous run still holds the lease',
      })
      return { status: 'skipped' }
    }
    return runHeld(name, holder, work, deps)
  })
}
