// The app's pool against a real Postgres: a connection the server ends while a transaction holds it (a Postgres
// restart, a failover, an idle-in-transaction timeout) fails that transaction and is logged, and never reaches the
// process as an uncaught exception (which the crash handler would turn into an exit).
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, afterEach, describe, expect, inject, test, vi } from 'vitest'
import { createPool } from './client'

const pool = createPool(inject('databaseUrl'))
const db = drizzle({ client: pool })

afterEach(() => vi.restoreAllMocks())
afterAll(async () => {
  await pool.end()
})

/** Ends a backend from a connection of its own, as a Postgres restart or `pg_terminate_backend` would. */
async function terminate(pid: number): Promise<void> {
  const admin = new pg.Client({ connectionString: inject('databaseUrl') })
  await admin.connect()
  try {
    await admin.query('select pg_terminate_backend($1)', [pid])
  } finally {
    await admin.end()
  }
}

function loggedEvents(write: { mock: { calls: unknown[][] } }): string[] {
  return write.mock.calls.flatMap((call) => {
    try {
      return [String(JSON.parse(String(call[0])).event)]
    } catch {
      return []
    }
  })
}

describe('createPool against Postgres', () => {
  test('a connection ended inside a transaction fails the transaction and is logged, not thrown', async () => {
    const write = vi
      .spyOn(process.stderr, 'write')
      .mockImplementation(() => true)

    const transaction = db.transaction(async (tx) => {
      const result = await tx.execute(sql`select pg_backend_pid() as pid`)
      await terminate(Number(result.rows.at(0)?.pid))
      // The checked-out client hears about it between two queries: that is the event that had no listener.
      await vi.waitFor(() =>
        expect(loggedEvents(write)).toContain('db_connection_lost'),
      )
      await tx.execute(sql`select 1`)
    })

    await expect(transaction).rejects.toThrow()
    expect(loggedEvents(write)).toContain('db_connection_lost')
    expect(loggedEvents(write)).not.toContain('db_idle_connection_lost')
    // The pool replaces the lost connection.
    const after = await db.execute(sql`select 1 as one`)
    expect(after.rows).toEqual([{ one: 1 }])
  })
})
