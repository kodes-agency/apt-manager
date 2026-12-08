// Bounded waits for a lock (review wave 4, B3). `withLockTimeout` sets Postgres `lock_timeout` for the rest of the
// current transaction (like SET LOCAL), so a statement that waits longer for any lock (an advisory lock included)
// fails with SQLSTATE 55P03 instead of waiting for ever. `isLockTimeout` recognises that failure, however the driver
// or Drizzle wrapped it, so a flow can turn it into its own "busy" or "conflict" answer.
import { sql } from 'drizzle-orm'
import type { AppDb } from './client'

/** How long a flow waits for a stay's lock before it gives up (webhook 500, owner "busy"). */
export const LOCK_WAIT_MS = 5_000

/** SQLSTATE lock_not_available: lock_timeout ran out (or NOWAIT found the lock taken). */
const LOCK_NOT_AVAILABLE = '55P03'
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

/** True for Postgres "lock not available" (lock_timeout), also when wrapped in `cause` (Drizzle's query error). */
export function isLockTimeout(error: unknown): boolean {
  let current: unknown = error
  for (let depth = 0; depth < MAX_CAUSE_DEPTH && current != null; depth += 1) {
    if (codeOf(current) === LOCK_NOT_AVAILABLE) return true
    current = causeOf(current)
  }
  return false
}
