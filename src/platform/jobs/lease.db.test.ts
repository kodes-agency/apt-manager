// The job lease in Postgres (P0.4 check 3): while one run holds it, another run of the same job is skipped, also
// from another container (Railway runs the old and the new one side by side during a deploy).
import { eq, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, afterEach, describe, expect, inject, test } from 'vitest'
import * as schema from '#/platform/db/schema'
import { createJobLease } from './lease'
import { runJob } from './run-job'
import type { JobDeps } from './run-job'

const db = drizzle(inject('databaseUrl'), { schema })
const lease = createJobLease(db)
const TTL_SECONDS = 600
const quietLog: JobDeps['log'] = { info: () => {}, error: () => {} }

afterEach(async () => {
  await db.delete(schema.jobLease)
})

afterAll(async () => {
  await db.$client.end()
})

describe('job lease', () => {
  test('a second holder is refused while the lease is held', async () => {
    expect(await lease.take('every-5-minutes', 'run-a', TTL_SECONDS)).toBe(true)
    expect(await lease.take('every-5-minutes', 'run-b', TTL_SECONDS)).toBe(
      false,
    )
  })

  test('other jobs are not blocked', async () => {
    await lease.take('every-5-minutes', 'run-a', TTL_SECONDS)
    expect(await lease.take('daily', 'run-b', TTL_SECONDS)).toBe(true)
  })

  test('an expired lease (a run that died) is taken over', async () => {
    await lease.take('every-5-minutes', 'run-a', TTL_SECONDS)
    await db
      .update(schema.jobLease)
      .set({ expiresAt: sql`now() - interval '1 second'` })
      .where(eq(schema.jobLease.name, 'every-5-minutes'))

    expect(await lease.take('every-5-minutes', 'run-b', TTL_SECONDS)).toBe(true)
    const rows = await db.select().from(schema.jobLease)
    expect(rows.map((row) => row.holder)).toEqual(['run-b'])
  })

  test('only the holder releases the lease', async () => {
    await lease.take('every-5-minutes', 'run-a', TTL_SECONDS)
    await lease.release('every-5-minutes', 'run-b')
    expect(await lease.take('every-5-minutes', 'run-c', TTL_SECONDS)).toBe(
      false,
    )

    await lease.release('every-5-minutes', 'run-a')
    expect(await lease.take('every-5-minutes', 'run-c', TTL_SECONDS)).toBe(true)
  })

  test('two runs started together: one does the work, the other is skipped', async () => {
    let holders = 0
    const deps = (holder: string): JobDeps => ({
      lease,
      log: quietLog,
      newHolder: () => holder,
      deadlineMs: 60_000,
      intervalMs: 5 * 60_000,
      staleAfterMs: 25 * 60_000,
    })
    let finish = () => {}
    const slowWork = () =>
      new Promise<void>((resolve) => {
        holders += 1
        finish = resolve
      })

    const first = runJob('every-5-minutes', slowWork, deps('run-a'))
    await expect.poll(() => holders).toBe(1)
    const second = await runJob('every-5-minutes', slowWork, deps('run-b'))
    finish()

    expect(second).toEqual({ status: 'skipped' })
    expect((await first).status).toBe('done')
    expect(holders).toBe(1)
    expect(await db.select().from(schema.jobLease)).toHaveLength(0)
  })
})
