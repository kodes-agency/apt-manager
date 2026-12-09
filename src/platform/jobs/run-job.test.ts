import { afterEach, describe, expect, test, vi } from 'vitest'
import { LEASE_SECONDS, runJob } from './run-job'
import type { DeadlineTimer, JobDeps, JobLease } from './run-job'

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

/** A lease that expires like the Postgres one, against a clock the test moves by hand. */
function expiringLease() {
  let nowMs = 0
  const held = new Map<string, { holder: string; expiresAtMs: number }>()
  const lease: JobLease = {
    take: async (name, holder, ttlSeconds) => {
      const current = held.get(name)
      if (current !== undefined && current.expiresAtMs > nowMs) return false
      held.set(name, { holder, expiresAtMs: nowMs + ttlSeconds * 1000 })
      return true
    },
    release: async (name, holder) => {
      if (held.get(name)?.holder === holder) held.delete(name)
    },
  }
  return { lease, advance: (ms: number) => (nowMs += ms) }
}

/** A deadline the test ends by hand (the injected clock): nothing waits on real time. */
function manualDeadline() {
  let expire: () => void = () => {}
  const started: number[] = []
  let cleared = 0
  const start = (ms: number): DeadlineTimer => {
    started.push(ms)
    return {
      expired: new Promise<void>((resolve) => {
        expire = resolve
      }),
      clear: () => {
        cleared += 1
      },
    }
  }
  return {
    start,
    expire: () => expire(),
    started: () => started,
    cleared: () => cleared,
  }
}

const DEADLINE_MS = 4 * 60_000

function setUp(lease: JobLease = inMemoryLease(), deadline = manualDeadline()) {
  const lines: LogLine[] = []
  const deps: JobDeps = {
    lease,
    log: {
      info: (event, fields) => lines.push({ level: 'info', event, fields }),
      error: (event, _error, fields) =>
        lines.push({ level: 'error', event, fields }),
    },
    newHolder: () => 'this-run',
    deadlineMs: DEADLINE_MS,
    startDeadline: deadline.start,
  }
  return { deps, lines, deadline }
}

/** Lets every queued promise callback run. */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve))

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

  test('a run past its deadline is failed and keeps the lease, so the schedule goes on and no second run starts', async () => {
    const lease = inMemoryLease()
    const { deps, lines, deadline } = setUp(lease)

    const outcome = runJob(
      'every-5-minutes',
      () => new Promise<void>(() => {}),
      deps,
    )
    await settle()
    deadline.expire()

    expect(await outcome).toEqual({ status: 'failed' })
    expect(deadline.started()).toEqual([DEADLINE_MS])
    expect(lease.held.get('every-5-minutes')).toBe('this-run')
    expect(lines).toMatchObject([
      {
        level: 'error',
        event: 'job_timed_out',
        fields: { job: 'every-5-minutes', deadlineMs: DEADLINE_MS },
      },
    ])
  })

  test.each([4 * 60_000, 10 * 60_000, 30 * 60_000])(
    'a late run keeps the lease well past its deadline (%i ms), so the next mark cannot overlap it',
    async (deadlineMs) => {
      const clock = expiringLease()
      const late = setUp(clock.lease)
      const running = runJob(
        'pull-bookings',
        () => new Promise<void>(() => {}),
        {
          ...late.deps,
          deadlineMs,
        },
      )
      await settle()
      late.deadline.expire()
      expect(await running).toEqual({ status: 'failed' })

      // The next mark comes after the deadline and after as long again: the late run may still be working.
      clock.advance(2 * deadlineMs)
      let ran = false
      const next = await runJob(
        'pull-bookings',
        async () => {
          ran = true
        },
        { ...setUp(clock.lease).deps, newHolder: () => 'next-run' },
      )

      expect(next).toEqual({ status: 'skipped' })
      expect(ran).toBe(false)
    },
  )

  test('a run that dies holds the lease for at least the usual lease time, and no longer than needed', async () => {
    const ttls: number[] = []
    const lease = inMemoryLease()
    const recording: JobLease = {
      ...lease,
      take: (name, holder, ttlSeconds) => {
        ttls.push(ttlSeconds)
        return lease.take(name, holder, ttlSeconds)
      },
    }
    await runJob('every-5-minutes', async () => {}, setUp(recording).deps)
    await runJob('pull-bookings', async () => {}, {
      ...setUp(recording).deps,
      deadlineMs: 10 * 60_000,
    })

    expect(ttls).toEqual([LEASE_SECONDS, 2 * 10 * 60 + 60])
  })

  test('a late run that settles releases only its own lease, never a newer holder', async () => {
    const lease = inMemoryLease()
    const { deps, lines, deadline } = setUp(lease)
    let finish: () => void = () => {}

    const outcome = await (async () => {
      const running = runJob(
        'every-5-minutes',
        () =>
          new Promise<void>((resolve) => {
            finish = resolve
          }),
        deps,
      )
      await settle()
      deadline.expire()
      return running
    })()
    expect(outcome).toEqual({ status: 'failed' })

    // The lease expired meanwhile and another run took it.
    lease.held.set('every-5-minutes', 'next-run')
    finish()
    await settle()

    expect(lease.held.get('every-5-minutes')).toBe('next-run')
    expect(lines.map((line) => line.event)).toEqual([
      'job_timed_out',
      'job_late_settled',
    ])
    expect(lines[1]).toMatchObject({ fields: { outcome: 'done' } })
  })

  test('a late run that throws is logged once, releases its lease and raises nothing unhandled', async () => {
    const lease = inMemoryLease()
    const { deps, lines, deadline } = setUp(lease)
    let fail: (error: Error) => void = () => {}

    const running = runJob(
      'every-5-minutes',
      () =>
        new Promise<void>((_, reject) => {
          fail = reject
        }),
      deps,
    )
    await settle()
    deadline.expire()
    await running
    fail(new Error('connect ETIMEDOUT'))
    await settle()

    expect(lease.held.size).toBe(0)
    expect(lines.map((line) => line.event)).toEqual([
      'job_timed_out',
      'job_late_settled',
    ])
    expect(lines[1]).toMatchObject({
      level: 'error',
      fields: { outcome: 'failed' },
    })
  })

  test('a run that ends in time clears its deadline', async () => {
    const { deps, deadline } = setUp()

    await runJob('every-5-minutes', async () => {}, deps)

    expect(deadline.cleared()).toBe(1)
  })
})

describe('runJob run id', () => {
  afterEach(() => vi.restoreAllMocks())

  test('every line the work writes carries the run id', async () => {
    const write = vi
      .spyOn(process.stdout, 'write')
      .mockImplementation(() => true)
    const { deps } = setUp()
    const { logInfo } = await import('#/platform/log')

    await runJob('every-5-minutes', async () => logInfo('inside'), deps)

    const line = JSON.parse(String(write.mock.calls[0]?.[0])) as Record<
      string,
      unknown
    >
    expect(line).toMatchObject({ event: 'inside', runId: 'this-run' })
  })
})
