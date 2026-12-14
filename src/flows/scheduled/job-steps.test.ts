// The required-integration rule of the scheduled jobs (pure): in production a missing Beds24, SwitchBot, monitor or
// alert channel fails the step and keeps the job on the stale-job watch; everywhere else the step is skipped as
// before. A deliberate pause is its own status and drops its job from the watch.
import { describe, expect, test, vi } from 'vitest'
import * as log from '#/platform/log'
import { allClean, notConfigured, paused, watchedJobs } from './job-steps'
import type { JobWatchServices } from './job-steps'
import { NO_PAUSES } from './pauses'

const NOT_PRODUCTION: JobWatchServices = {
  access: null,
  bookingSource: null,
  beds24WritesEnabled: true,
  isProduction: false,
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
  isProduction: false,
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

  test.each(['beds24', 'switchbot', 'healthcheck', 'alert_channel'] as const)(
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

  describe('the required-integration error line', () => {
    const missing = (at: Date) => ({ isProduction: true, now: () => at })
    const T0 = new Date('2027-01-10T08:00:00Z')
    const after = (minutes: number): Date =>
      new Date(T0.getTime() + minutes * 60_000)

    test('is logged once an hour per integration, while the step keeps failing every run', () => {
      const error = vi.spyOn(log, 'logErrorFields').mockReturnValue()
      const services = { isProduction: true, now: () => clock }
      let clock = T0

      const statuses = [0, 5, 10, 59].map((minutes) => {
        clock = after(minutes)
        return notConfigured(services, 'job', 'step', 'beds24')
      })
      expect(statuses).toEqual(['failed', 'failed', 'failed', 'failed'])
      expect(error).toHaveBeenCalledTimes(1)

      clock = after(60)
      notConfigured(services, 'job', 'step', 'beds24')
      expect(error).toHaveBeenCalledTimes(2)
      error.mockRestore()
    })

    test('each integration has its own hour, and steps of one integration share it', () => {
      const error = vi.spyOn(log, 'logErrorFields').mockReturnValue()
      const services = missing(T0)

      notConfigured(services, 'every-5-minutes', 'write-back-links', 'beds24')
      notConfigured(services, 'pull-bookings', 'pull-bookings', 'beds24')
      notConfigured(
        services,
        'every-5-minutes',
        'reconcile-access',
        'switchbot',
      )

      expect(error.mock.calls.map(([, fields]) => fields)).toEqual([
        {
          job: 'every-5-minutes',
          step: 'write-back-links',
          integration: 'beds24',
        },
        {
          job: 'every-5-minutes',
          step: 'reconcile-access',
          integration: 'switchbot',
        },
      ])
      error.mockRestore()
    })
  })

  test('the monitor and the alert channel are skipped outside production', () => {
    vi.spyOn(log, 'logInfo').mockReturnValue()
    expect(notConfigured(NOT_PRODUCTION, 'job', 'ping', 'healthcheck')).toBe(
      'skipped',
    )
    expect(
      notConfigured(NOT_PRODUCTION, 'job', 'deliver', 'alert_channel'),
    ).toBe('skipped')
    vi.restoreAllMocks()
  })
})

describe('paused', () => {
  test('reports paused, says so in the log, and does not make the run unclean', () => {
    const info = vi.spyOn(log, 'logInfo').mockReturnValue()
    const status = paused('every-5-minutes', 'reconcile-access', 'door_codes', [
      'environment',
      'setting',
    ])
    expect(status).toBe('paused')
    expect(info).toHaveBeenCalledWith('step_paused', {
      job: 'every-5-minutes',
      step: 'reconcile-access',
      pause: 'door_codes',
      by: 'environment+setting',
    })
    expect(allClean(['ok', status, 'skipped'])).toBe(true)
    info.mockRestore()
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
    expect(watchedJobs(NOT_PRODUCTION, NO_PAUSES)).toEqual(ALWAYS)
  })

  test('in production the jobs of a missing integration stay watched, so they go stale and alert', () => {
    expect(watchedJobs(PRODUCTION, NO_PAUSES)).toEqual([
      ...ALWAYS,
      'reconcile-access',
      'write-back-links',
      'pull-bookings',
    ])
  })

  test('configured integrations are watched everywhere', () => {
    expect(watchedJobs(CONFIGURED, NO_PAUSES)).toEqual([
      ...ALWAYS,
      'reconcile-access',
      'write-back-links',
      'pull-bookings',
    ])
  })

  test('with Beds24 writes off the link write-back is not watched: it never runs', () => {
    expect(
      watchedJobs({ ...CONFIGURED, beds24WritesEnabled: false }, NO_PAUSES),
    ).not.toContain('write-back-links')
    expect(
      watchedJobs({ ...CONFIGURED, beds24WritesEnabled: false }, NO_PAUSES),
    ).toContain('pull-bookings')
  })

  test('paused door codes drop the door-code job from the watch, even in production, whatever paused them', () => {
    for (const services of [CONFIGURED, PRODUCTION]) {
      for (const by of [['environment'], ['setting']] as const) {
        expect(
          watchedJobs(services, { ...NO_PAUSES, door_codes: by }),
        ).not.toContain('reconcile-access')
      }
    }
  })
})

test('the chat pause suspends the link monitor only for direct delivery', () => {
  const pauses = { ...NO_PAUSES, guest_messages: ['setting'] as const }
  expect(
    watchedJobs({ ...PRODUCTION, guestLinkChatEnabled: true }, pauses),
  ).not.toContain('write-back-links')
  expect(watchedJobs(PRODUCTION, pauses)).toContain('write-back-links')
})
