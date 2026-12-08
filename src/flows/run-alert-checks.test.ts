import { describe, expect, test } from 'vitest'
import { JOB_NAMES } from '#/modules/alerts'
import {
  JOB_INTERVAL_MINUTES,
  jobLastSuccessKey,
  staleMinutes,
} from './run-alert-checks'

const T = new Date('2027-01-01T00:00:00Z')
const after = (m: number): Date => new Date(T.getTime() + m * 60_000)

describe('staleMinutes', () => {
  test.each([
    ['every-5-minutes', 25, null],
    ['every-5-minutes', 26, 26],
    ['pull-bookings', 35, null],
    ['pull-bookings', 36, 36],
    ['daily-checks', 24 * 60 + 20, null],
    ['daily-checks', 24 * 60 + 21, 24 * 60 + 21],
  ] as const)('%s after %i minutes → %s', (job, minutes, expected) => {
    expect(staleMinutes(job, T, after(minutes), 20)).toBe(expected)
  })

  test('a last success in the future (clock skew) is not stale', () => {
    expect(staleMinutes('daily-checks', after(10), T, 20)).toBeNull()
  })
})

describe('job intervals', () => {
  test('every known job has an interval and its own state key', () => {
    for (const job of JOB_NAMES) {
      expect(JOB_INTERVAL_MINUTES[job]).toBeGreaterThan(0)
    }
    expect(new Set(JOB_NAMES.map(jobLastSuccessKey)).size).toBe(
      JOB_NAMES.length,
    )
    expect(jobLastSuccessKey('pull-bookings')).toBe(
      'job.pull-bookings.last_success',
    )
  })
})
