// Starts the scheduled jobs when the server starts (registered in vite.config.ts), logs process-level crashes as JSON,
// and validates the configuration at start.
import { definePlugin } from 'nitro'
import { getServices } from '#/container'
import { startSchedules, stopOnShutdown } from '#/platform/jobs/scheduler'
import { logError, logInfo } from '#/platform/log'
import { logProcessCrashes } from '#/platform/process-crash'
import { schedulesFor } from './schedules'

/** Node's exit code for a start that cannot go on. */
const CONFIG_INVALID_EXIT_CODE = 1

/**
 * Validates the environment and builds the services (adapters, key ring) now, so a bad configuration stops the
 * server at start, before it takes traffic, instead of at the first /healthz or job tick. The refusal rules of
 * src/platform/env.ts run here too. The log line names variables only, never a value.
 */
function buildServicesAtStart(): void {
  try {
    getServices()
  } catch (error: unknown) {
    logError('config_invalid', error)
    process.exit(CONFIG_INVALID_EXIT_CODE)
  }
}

export default definePlugin(() => {
  const stop = startSchedules(schedulesFor(getServices), {
    crashed: (job, error) => logError('job_crashed', error, { job }),
    skipped: (job) =>
      logInfo('job_skipped', {
        job,
        reason: 'previous run in this process still going',
      }),
  })
  // On SIGTERM no new run starts; the one in flight may finish and keeps its lease (see stopOnShutdown).
  stopOnShutdown(stop)

  // Synchronous, so it ends the start (or not) before the first schedule mark can come.
  logProcessCrashes()
  buildServicesAtStart()
})
