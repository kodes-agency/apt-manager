import { describe, expect, test, vi } from 'vitest'
import { isJobName } from '#/modules/alerts'
import { JOB_INTERVAL_MINUTES } from '../run-alert-checks'
import type { AppServices } from '../services'
import { schedulesFor } from './schedules'

/** Minutes between two runs of a cron this app uses: `*\/N * * * *` or a fixed daily time. */
function intervalMinutes(cron: string): number {
  const everyN = /^\*\/(\d+) \* \* \* \*$/.exec(cron)
  if (everyN) return Number(everyN[1])
  if (/^\d+ \d+ \* \* \*$/.test(cron)) return 24 * 60
  throw new Error(`unexpected cron ${cron}`)
}

describe('schedules', () => {
  test('the three jobs of architecture section 7, in UTC', () => {
    const schedules = schedulesFor(() => {
      throw new Error('not built at start-up')
    })
    expect(schedules.map((s) => [s.name, s.cron])).toEqual([
      ['every-5-minutes', '*/5 * * * *'],
      ['pull-bookings', '*/15 * * * *'],
      ['daily-checks', '30 1 * * *'],
    ])
  })

  test('each cron matches the interval job health judges the job by', () => {
    for (const { name, cron } of schedulesFor(() => ({}) as AppServices)) {
      expect(isJobName(name)).toBe(true)
      if (!isJobName(name)) continue
      expect(intervalMinutes(cron)).toBe(JOB_INTERVAL_MINUTES[name])
    }
  })

  test('services are built when a run starts, not when the schedules are made', () => {
    const services = vi.fn(() => {
      throw new Error('env missing')
    })
    schedulesFor(services)
    expect(services).not.toHaveBeenCalled()
  })
})
