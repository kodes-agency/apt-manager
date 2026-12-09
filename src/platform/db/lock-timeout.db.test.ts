// The bounded advisory-lock helpers against a real Postgres: they bound the wait when the transaction has no bound
// yet, and they keep a shorter bound the caller set first (tests rely on that to wait 200 ms instead of 5 s).
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, describe, expect, inject, test } from 'vitest'
import type { AppDb } from './client'
import {
  LOCK_WAIT_MS,
  isLockTimeout,
  lockNamedXact,
  withLockTimeout,
} from './lock-timeout'

const db = drizzle(inject('databaseUrl'))
const SHORT_WAIT_MS = 200

afterAll(async () => {
  await db.$client.end()
})

async function lockTimeoutOf(tx: AppDb): Promise<string> {
  const result = await tx.execute(
    sql`select current_setting('lock_timeout') as value`,
  )
  return String(result.rows.at(0)?.value)
}

/** Holds the named lock in its own transaction until `release`. */
async function holdNamed(name: string): Promise<() => Promise<void>> {
  let release: () => void = () => undefined
  let held: () => void = () => undefined
  const isHeld = new Promise<void>((resolve) => {
    held = resolve
  })
  const holder = db.transaction(async (tx) => {
    await lockNamedXact(tx, name)
    held()
    await new Promise<void>((resolve) => {
      release = resolve
    })
  })
  await isHeld
  return async () => {
    release()
    await holder
  }
}

describe('lockNamedXact', () => {
  test('bounds the rest of the transaction at the default wait when nothing set a bound before', async () => {
    await db.transaction(async (tx) => {
      expect(await lockTimeoutOf(tx)).toBe('0')
      await lockNamedXact(tx, 'lock-timeout-test.default')
      expect(await lockTimeoutOf(tx)).toBe(`${LOCK_WAIT_MS / 1000}s`)
    })
  })

  test('keeps the shorter bound the caller set first, and fails with a lock timeout when the lock is held', async () => {
    const release = await holdNamed('lock-timeout-test.held')
    try {
      const waiting = db.transaction(async (tx) => {
        await withLockTimeout(tx, SHORT_WAIT_MS)
        await lockNamedXact(tx, 'lock-timeout-test.held')
      })
      await expect(waiting).rejects.toSatisfy(isLockTimeout)
    } finally {
      await release()
    }
  })

  test('a bound lasts for one transaction only', async () => {
    await db.transaction((tx) => lockNamedXact(tx, 'lock-timeout-test.once'))
    await db.transaction(async (tx) => {
      expect(await lockTimeoutOf(tx)).toBe('0')
    })
  })
})
