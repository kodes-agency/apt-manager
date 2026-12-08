// Starts the scheduled jobs inside the web service (UTC). The timers do not keep the process alive, so when Railway
// stops the container (SIGTERM) the process ends once in-flight requests and runs are done. A mark that comes
// while the previous run of the same schedule is still going is skipped here; runJob's lease does the same across
// containers.
import { Cron, scheduledJobs } from 'croner'

export interface Schedule {
  readonly name: string
  /** Five-part cron expression in UTC */
  readonly cron: string
  readonly run: () => Promise<unknown>
}

export interface ScheduleEvents {
  /** The run threw (runJob catches the work's own errors, so this is a fault around it). */
  readonly crashed: (name: string, error: unknown) => void
  /** A mark came while the previous run in this process was still going. */
  readonly skipped: (name: string) => void
}

/** Starts each schedule, replacing one already running under the same name. Returns a function that stops them. */
export function startSchedules(
  schedules: ReadonlyArray<Schedule>,
  events: ScheduleEvents,
): () => void {
  const jobs = schedules.map(({ name, cron, run }) => {
    scheduledJobs.find((job) => job.name === name)?.stop()
    return new Cron(
      cron,
      {
        name,
        timezone: 'UTC',
        unref: true,
        protect: () => events.skipped(name),
        catch: (error: unknown) => events.crashed(name, error),
      },
      async () => {
        await run()
      },
    )
  })
  return () => {
    for (const job of jobs) job.stop()
  }
}

/** The part of `process` that `stopOnShutdown` uses, so a test can pass its own emitter. */
export interface ShutdownSignals {
  readonly once: (signal: 'SIGTERM', listener: () => void) => unknown
}

/**
 * Stops the schedules when the container is told to stop (SIGTERM), so the dying container starts no new run while
 * the one in flight finishes. It does not release a held lease: the run may still be working until Railway's
 * SIGKILL, and a released lease would let the new container start a second run next to it. A hard kill is bounded
 * by the lease's own expiry instead.
 */
export function stopOnShutdown(
  stop: () => void,
  signals: ShutdownSignals = process,
): void {
  signals.once('SIGTERM', stop)
}
