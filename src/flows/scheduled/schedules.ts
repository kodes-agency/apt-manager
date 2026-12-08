// Every scheduled job, with its cron in UTC (architecture section 7). Started by nitro-plugin.ts. Each run takes its
// services (adapters built from env by src/container.ts) when it starts, so starting the schedules reads no env.
import { getServices } from '#/container'
import type { Schedule } from '#/platform/jobs/scheduler'
import type { AppServices } from '../services'
import { DAILY_CHECKS, runDailyJob } from './daily-job'
import { EVERY_5_MINUTES, runEvery5Minutes } from './every-5-minutes'
import { PULL_BOOKINGS, runPullJob } from './pull-job'

export function schedulesFor(
  services: () => AppServices,
): ReadonlyArray<Schedule> {
  return [
    {
      name: EVERY_5_MINUTES,
      cron: '*/5 * * * *',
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

export const SCHEDULES: ReadonlyArray<Schedule> = schedulesFor(getServices)
