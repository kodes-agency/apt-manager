// The times each scheduled job hands runJob: its interval is the one job health judges it by, and job_stale fires
// after the interval plus the default grace, so the lease is planned on the same numbers as the alert.
import { describe, expect, test } from 'vitest'
import { leaseSecondsFor } from '#/platform/jobs/run-job'
import { DAILY_DEADLINE_MS } from './daily-job'
import { EVERY_5_MINUTES_DEADLINE_MS } from './every-5-minutes'
import { scheduledJobTimes } from './job-times'
import { PULL_DEADLINE_MS } from './pull-job'

const MINUTE = 60_000

describe('scheduledJobTimes', () => {
  test.each([
    ['every-5-minutes', EVERY_5_MINUTES_DEADLINE_MS, 5, 25, 450],
    ['pull-bookings', PULL_DEADLINE_MS, 15, 35, 840],
    ['daily-checks', DAILY_DEADLINE_MS, 24 * 60, 24 * 60 + 20, 1260],
  ] as const)(
    '%s: its interval, when it goes stale, and its lease',
    (job, deadlineMs, everyMinutes, staleAfterMinutes, leaseSeconds) => {
      const times = scheduledJobTimes(job, deadlineMs)
      expect(times).toEqual({
        deadlineMs,
        intervalMs: everyMinutes * MINUTE,
        staleAfterMs: staleAfterMinutes * MINUTE,
      })
      expect(leaseSecondsFor(times)).toBe(leaseSeconds)
    },
  )
})
