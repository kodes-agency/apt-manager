// The required-integration rule of the scheduled jobs (pure): in production a missing Beds24 or SwitchBot fails the
// step and keeps the job on the stale-job watch; everywhere else the step is skipped as before.
import { describe, expect, test, vi } from 'vitest'
import * as log from '#/platform/log'
import { notConfigured, watchedJobs } from './job-steps'
import type { JobWatchServices } from './job-steps'

const NOT_PRODUCTION: JobWatchServices = {
  access: null,
  bookingSource: null,
  beds24WritesEnabled: true,
}
const PRODUCTION: JobWatchServices = { ...NOT_PRODUCTION, isProduction: true }
const CONFIGURED: JobWatchServices = {
  access: {
    openRun: () => {
      throw new Error('not used')
    },
    prefix: 'aptm-t-',
    dailyCallLimit: 1,
    cleanupEnabled: false,
  },
  bookingSource: () => {
    throw new Error('not used')
  },
  beds24WritesEnabled: true,
}

describe('notConfigured', () => {
  test('is skipped outside production and says so in the log', () => {
    const info = vi.spyOn(log, 'logInfo').mockReturnValue()
    expect(notConfigured(NOT_PRODUCTION, 'job', 'step', 'beds24')).toBe(
      'skipped',
    )
    expect(info).toHaveBeenCalledWith('integration_not_configured', {
      job: 'job',
      step: 'step',
      integration: 'beds24',
    })
    info.mockRestore()
  })

  test.each(['beds24', 'switchbot'] as const)(
    'is failed in production when %s is missing, with its own log event',
    (integration) => {
      const error = vi.spyOn(log, 'logErrorFields').mockReturnValue()
      expect(notConfigured(PRODUCTION, 'job', 'step', integration)).toBe(
        'failed',
      )
      expect(error).toHaveBeenCalledWith('required_integration_missing', {
        job: 'job',
        step: 'step',
        integration,
      })
      error.mockRestore()
    },
  )

  test('the healthcheck is never a required integration of a step', () => {
    vi.spyOn(log, 'logInfo').mockReturnValue()
    expect(notConfigured(PRODUCTION, 'job', 'ping', 'healthcheck')).toBe(
      'skipped',
    )
    vi.restoreAllMocks()
  })
})

describe('watchedJobs', () => {
  const ALWAYS = [
    'every-5-minutes',
    'run-alert-checks',
    'daily-checks',
    'purge-expired',
  ]

  test('outside production an integration that is not configured drops its jobs from the watch', () => {
    expect(watchedJobs(NOT_PRODUCTION)).toEqual(ALWAYS)
  })

  test('in production the jobs of a missing integration stay watched, so they go stale and alert', () => {
    expect(watchedJobs(PRODUCTION)).toEqual([
      ...ALWAYS,
      'reconcile-access',
      'write-back-links',
      'pull-bookings',
    ])
  })

  test('configured integrations are watched everywhere', () => {
    expect(watchedJobs(CONFIGURED)).toEqual([
      ...ALWAYS,
      'reconcile-access',
      'write-back-links',
      'pull-bookings',
    ])
  })

  test('with Beds24 writes off the link write-back is not watched: it never runs', () => {
    expect(
      watchedJobs({ ...CONFIGURED, beds24WritesEnabled: false }),
    ).not.toContain('write-back-links')
    expect(
      watchedJobs({ ...CONFIGURED, beds24WritesEnabled: false }),
    ).toContain('pull-bookings')
  })
})
