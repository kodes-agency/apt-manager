// scripts/migrate.mjs (Railway's pre-deploy command) against a real Postgres: a migration that cannot get a lock within
// its bound fails the deploy quickly instead of queueing live traffic behind it (the old container keeps serving).
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, describe, expect, inject, test } from 'vitest'

const run = promisify(execFile)
const db = drizzle(inject('databaseUrl'))

afterAll(async () => {
  await db.$client.end()
})

async function migrateScript() {
  const started = performance.now()
  const result = await run('node', ['scripts/migrate.mjs'], {
    env: { PATH: process.env.PATH, DATABASE_URL: inject('databaseUrl') },
  }).then(
    (output) => ({ code: 0, ...output }),
    (error: { code: number; stdout: string; stderr: string }) => error,
  )
  return { ...result, ms: performance.now() - started }
}

/** Holds a lock every migration run needs (the migrations table), as a busy app transaction would hold a table. */
async function holdMigrationsTable(): Promise<{
  release: () => Promise<void>
}> {
  let release: () => void = () => undefined
  let held: () => void = () => undefined
  const isHeld = new Promise<void>((resolve) => {
    held = resolve
  })
  const holder = db.transaction(async (tx) => {
    await tx.execute(
      sql`lock table drizzle.__drizzle_migrations in access exclusive mode`,
    )
    held()
    await new Promise<void>((resolve) => {
      release = resolve
    })
  })
  await isHeld
  return {
    release: async () => {
      release()
      await holder
    },
  }
}

describe('scripts/migrate.mjs', () => {
  test('applies nothing new on a migrated database', async () => {
    const result = await migrateScript()
    expect(result.code).toBe(0)
    expect(result.stdout).toMatch(/Migrations applied/)
  })

  // 30 s, above the 20 s default: the script waits out its own 10 s lock timeout and starts a process first.
  test('fails after its lock timeout (10 s) instead of waiting behind a held lock', async () => {
    const lock = await holdMigrationsTable()
    try {
      const result = await migrateScript()
      expect(result.code).toBe(1)
      expect(result.stderr).toMatch(/lock timeout/)
      expect(result.ms).toBeLessThan(20_000)
    } finally {
      await lock.release()
    }
  }, 30_000)
})
