// Every scheduled job, with its cron in UTC (architecture section 7). Started by nitro-plugin.ts.
import type { Schedule } from '#/platform/jobs/scheduler'
import { EVERY_5_MINUTES, runEvery5Minutes } from './every-5-minutes'

export const SCHEDULES: ReadonlyArray<Schedule> = [
  { name: EVERY_5_MINUTES, cron: '*/5 * * * *', run: runEvery5Minutes },
]
