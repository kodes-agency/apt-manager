// Every scheduled job, with its cron in UTC (architecture section 7). Started by nitro-plugin.ts, which hands in the
// container's getServices: a flow never fetches its services itself. Each run takes its services (adapters built
// from env by src/container.ts) when it starts, so starting the schedules reads no env.
import type { Schedule } from '#/platform/jobs/scheduler'
import type { AppServices } from '../services'
import { FREQUENT_JOB_MINUTES } from './cadence'
import { DAILY_CHECKS, runDailyJob } from './daily-job'
import { EVERY_5_MINUTES, runEvery5Minutes } from './every-5-minutes'
import { PULL_BOOKINGS, runPullJob } from './pull-job'

export function schedulesFor(
  services: () => AppServices,
): ReadonlyArray<Schedule> {
  return [
    {
      name: EVERY_5_MINUTES,
      cron: `*/${FREQUENT_JOB_MINUTES} * * * *`,
      run: () => runEvery5Minutes(services()),
    },
    {
      // Assumption (architecture 7): every 15 minutes until P0.2 measures the Beds24 credit costs.
      name: PULL_BOOKINGS,
      cron: '*/15 * * * *',
      run: () => runPullJob(services()),
    },
    {
      // 03:30–04:30 Sofia time.
      name: DAILY_CHECKS,
      cron: '30 1 * * *',
      run: () => runDailyJob(services()),
    },
  ]
}
