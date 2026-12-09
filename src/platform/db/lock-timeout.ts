// Bounded waits for a lock. `withLockTimeout` sets Postgres `lock_timeout` for the rest of the
// current transaction (like SET LOCAL), so a statement that waits longer for any lock (an advisory lock included)
// fails with SQLSTATE 55P03 instead of waiting for ever. `isLockTimeout` recognises that failure, and a deadlock
// (40P01), however the driver or Drizzle wrapped it, so a flow can turn it into its own "busy" or "conflict" answer.
import { sql } from 'drizzle-orm'
import type { AppDb } from './client'

/** How long a flow waits for a stay's lock before it gives up (webhook 500, owner "busy"). */
export const LOCK_WAIT_MS = 5_000

/**
 * SQLSTATE lock_not_available (lock_timeout ran out, or NOWAIT found the lock taken) and deadlock_detected (Postgres
 * chose this transaction as the victim of a lock cycle). Both roll the transaction back with nothing written, so the
 * answer is the same: busy, try again.
 */
const BUSY_CODES: ReadonlySet<unknown> = new Set(['55P03', '40P01'])
const MAX_CAUSE_DEPTH = 5

/** Run first inside a transaction: later lock waits of this transaction end after `ms` (default LOCK_WAIT_MS). */
export async function withLockTimeout(
  tx: AppDb,
  ms: number = LOCK_WAIT_MS,
): Promise<void> {
  if (!Number.isSafeInteger(ms) || ms <= 0) {
    throw new Error('Lock timeout must be a positive whole number of ms')
  }
  await tx.execute(sql`select set_config('lock_timeout', ${`${ms}ms`}, true)`)
}

/**
 * Like `withLockTimeout`, but leaves a bound the transaction already has (an earlier lock's, or a shorter one a caller
 * chose), so taking a second lock never stretches the wait of the first.
 */
async function ensureLockTimeout(tx: AppDb, ms: number): Promise<void> {
  await tx.execute(sql`select set_config(
    'lock_timeout',
    case when current_setting('lock_timeout') = '0' then ${`${ms}ms`}::text else current_setting('lock_timeout') end,
    true)`)
}

/**
 * A transaction-scoped advisory lock on a name, with a bounded wait (LOCK_WAIT_MS unless the transaction already
 * has a bound): a caller behind a stuck holder fails with a lock timeout (`isLockTimeout`) instead of waiting for
 * ever. Call it first inside the transaction; it is released at commit or rollback.
 */
export async function lockNamedXact(tx: AppDb, name: string): Promise<void> {
  await ensureLockTimeout(tx, LOCK_WAIT_MS)
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${name}, 0))`,
  )
}

/** The same bounded wait for a lock with a fixed number as its key. */
export async function lockNumberedXact(tx: AppDb, key: number): Promise<void> {
  await ensureLockTimeout(tx, LOCK_WAIT_MS)
  await tx.execute(sql`select pg_advisory_xact_lock(${key})`)
}

function codeOf(error: unknown): unknown {
  return typeof error === 'object' && error !== null && 'code' in error
    ? error.code
    : undefined
}

function causeOf(error: unknown): unknown {
  return typeof error === 'object' && error !== null && 'cause' in error
    ? error.cause
    : undefined
}

/**
 * True for Postgres "lock not available" (lock_timeout) and for a deadlock, also when wrapped in `cause` (Drizzle's
 * query error). A deadlock victim is rolled back like a lock timeout and no caller reuses the transaction, so every
 * caller's "busy" or "conflict" answer fits it too. The lock orders are still kept so that a deadlock does not happen.
 */
export function isLockTimeout(error: unknown): boolean {
  let current: unknown = error
  for (let depth = 0; depth < MAX_CAUSE_DEPTH && current != null; depth += 1) {
    if (BUSY_CODES.has(codeOf(current))) return true
    current = causeOf(current)
  }
  return false
}
