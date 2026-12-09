// Starts the scheduled jobs when the server starts (registered in vite.config.ts).
import { definePlugin } from 'nitro'
import { getServices } from '#/container'
import { startSchedules, stopOnShutdown } from '#/platform/jobs/scheduler'
import { logError, logInfo } from '#/platform/log'
import { schedulesFor } from './schedules'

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
})
