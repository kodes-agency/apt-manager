import { describe, expect, test } from 'vitest'
import { runJob } from './run-job'
import type { JobDeps, JobLease } from './run-job'

interface LogLine {
  readonly level: 'info' | 'error'
  readonly event: string
  readonly fields: Readonly<Record<string, unknown>>
}

function inMemoryLease(): JobLease & { readonly held: Map<string, string> } {
  const held = new Map<string, string>()
  return {
    held,
    take: async (name, holder) => {
      if (held.has(name)) return false
      held.set(name, holder)
      return true
    },
    release: async (name, holder) => {
      if (held.get(name) === holder) held.delete(name)
    },
  }
}

function setUp(lease: JobLease = inMemoryLease()) {
  const lines: LogLine[] = []
  const deps: JobDeps = {
    lease,
    log: {
      info: (event, fields) => lines.push({ level: 'info', event, fields }),
      error: (event, _error, fields) =>
        lines.push({ level: 'error', event, fields }),
    },
    newHolder: () => 'this-run',
  }
  return { deps, lines }
}

describe('runJob', () => {
  test('runs the work, logs it and releases the lease', async () => {
    const lease = inMemoryLease()
    const { deps, lines } = setUp(lease)
    let runs = 0

    const outcome = await runJob(
      'every-5-minutes',
      async () => {
        runs += 1
      },
      deps,
    )

    expect(outcome.status).toBe('done')
    expect(runs).toBe(1)
    expect(lease.held.size).toBe(0)
    expect(lines).toMatchObject([
      { level: 'info', event: 'job_done', fields: { job: 'every-5-minutes' } },
    ])
  })

  test('skips the run while another run holds the lease', async () => {
    const lease = inMemoryLease()
    lease.held.set('every-5-minutes', 'earlier-run')
    const { deps, lines } = setUp(lease)
    let runs = 0

    const outcome = await runJob(
      'every-5-minutes',
      async () => {
        runs += 1
      },
      deps,
    )

    expect(outcome).toEqual({ status: 'skipped' })
    expect(runs).toBe(0)
    expect(lease.held.get('every-5-minutes')).toBe('earlier-run')
    expect(lines).toMatchObject([
      {
        level: 'info',
        event: 'job_skipped',
        fields: { job: 'every-5-minutes' },
      },
    ])
  })

  test('a failed run is logged and still releases the lease', async () => {
    const lease = inMemoryLease()
    const { deps, lines } = setUp(lease)

    const outcome = await runJob(
      'every-5-minutes',
      async () => {
        throw new Error('SwitchBot timed out')
      },
      deps,
    )

    expect(outcome).toEqual({ status: 'failed' })
    expect(lease.held.size).toBe(0)
    expect(lines).toMatchObject([
      {
        level: 'error',
        event: 'job_failed',
        fields: { job: 'every-5-minutes' },
      },
    ])
  })

  test('does not run the work when the lease cannot be checked', async () => {
    const { deps, lines } = setUp({
      take: async () => {
        throw new Error('connect ECONNREFUSED')
      },
      release: async () => {},
    })
    let runs = 0

    const outcome = await runJob(
      'every-5-minutes',
      async () => {
        runs += 1
      },
      deps,
    )

    expect(outcome).toEqual({ status: 'failed' })
    expect(runs).toBe(0)
    expect(lines).toMatchObject([{ level: 'error', event: 'job_lease_failed' }])
  })

  test('a lease that cannot be released is logged, and the run still counts', async () => {
    const { deps, lines } = setUp({
      take: async () => true,
      release: async () => {
        throw new Error('connect ECONNREFUSED')
      },
    })

    const outcome = await runJob('every-5-minutes', async () => {}, deps)

    expect(outcome.status).toBe('done')
    expect(lines.map((line) => line.event)).toEqual([
      'job_done',
      'job_lease_release_failed',
    ])
  })
})
