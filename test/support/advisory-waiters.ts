// Waits until a transaction in this test's database is blocked on a lock (an advisory lock, or any lock), so a race
// test releases the holder at the right moment instead of after a guessed sleep.
import { sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'

const POLL_EVERY_MS = 10
const MAX_POLLS = 200

/**
 * pg_locks is server-wide and the local Postgres is shared by every test run on the machine, so only waiters in the
 * database this connection is using count.
 */
export async function waitForAdvisoryLockWaiter(
  db: NodePgDatabase,
  what: string,
): Promise<void> {
  for (let i = 0; i < MAX_POLLS; i += 1) {
    const result = await db.execute(
      sql`select count(*)::int as n from pg_locks
          where locktype = 'advisory' and not granted
            and database = (select oid from pg_database where datname = current_database())`,
    )
    if (Number(result.rows[0]?.n) > 0) return
    await new Promise((resolve) => setTimeout(resolve, POLL_EVERY_MS))
  }
  throw new Error(`no transaction is waiting for ${what}`)
}

/**
 * Waits until a session in this test's database is blocked on a lock of any kind (a row another transaction holds, for
 * one). pg_stat_activity is filtered to this database, as above.
 */
export async function waitForLockWaiter(
  db: NodePgDatabase,
  what: string,
): Promise<void> {
  for (let i = 0; i < MAX_POLLS; i += 1) {
    const result = await db.execute(
      sql`select count(*)::int as n from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'`,
    )
    if (Number(result.rows[0]?.n) > 0) return
    await new Promise((resolve) => setTimeout(resolve, POLL_EVERY_MS))
  }
  throw new Error(`no transaction is waiting for ${what}`)
}
