import { drizzle } from 'drizzle-orm/node-postgres'
import type { NodePgQueryResultHKT } from 'drizzle-orm/node-postgres'
import type { PgDatabase } from 'drizzle-orm/pg-core'
import pg from 'pg'
import { getEnv } from '#/platform/env'
import { logError } from '#/platform/log'
import * as authSchema from './auth-schema'
import * as appSchema from './schema'

const schema = { ...appSchema, ...authSchema }

type Database = ReturnType<typeof createDb>

/**
 * What every repo function takes first: the client from `getDb()` or a transaction inside it. Repos query through
 * their own imported tables, so the schema generic stays open; a narrower one rejects `getDb()` and its transactions.
 */
export type AppDb = PgDatabase<NodePgQueryResultHKT, Record<string, unknown>>

/** At most this many connections (pg's default, written down). */
export const POOL_MAX = 10
/**
 * A query waiting this long for a free connection fails instead of waiting for ever: transactions waiting for a
 * stay's lock must never starve the one holding it of a connection (review wave 4, B3).
 */
export const POOL_CONNECTION_TIMEOUT_MS = 10_000
/**
 * Time limits that keep a stuck connection from holding a stay's lock for ever (review L7-04, INT-1).
 * - A statement running longer than this is cancelled by Postgres. Nothing in the app legitimately runs one for 30 s
 *   (a few apartments, small tables); migrations use their own connection and are not bound by it.
 * - `query_timeout` is pg's client-side limit, a little above the server's, for a connection that stopped answering.
 * - A transaction left open and idle this long is ended by Postgres. The longest legitimate idle stretch is the
 *   Beds24 link write, which holds the stay's lock across one HTTP call (5 s limit, no retries, about 10 s with the
 *   token fetch), so 60 s leaves a wide margin.
 * No global `lock_timeout`: the flows set their own with `withLockTimeout`.
 */
export const STATEMENT_TIMEOUT_MS = 30_000
export const QUERY_TIMEOUT_MS = 45_000
export const IDLE_IN_TRANSACTION_TIMEOUT_MS = 60_000

/**
 * Logs an error a connection reports while a query or transaction holds it. The pool listens on a connection only
 * while it is idle (its own listener, see `createPool`), so one the server ends mid-transaction (Postgres restart,
 * failover, `idle_in_transaction_session_timeout`) would otherwise throw as an uncaught exception, which the crash
 * handler turns into an exit. The transaction still fails on its next query; the pool then drops the connection.
 */
function logCheckedOutConnectionErrors(client: pg.PoolClient): void {
  client.on('error', (error) => {
    // A second listener is the pool's own idle one: it reports the error as `db_idle_connection_lost`.
    if (client.listenerCount('error') > 1) return
    logError('db_connection_lost', error)
  })
}

/**
 * The connection pool. An idle connection that drops (Postgres restart, proxy reset) is reported as an `error`
 * event on the pool; without a listener Node would end the process. The next query opens a new connection. A
 * connection that drops while in use is logged by its own listener (`logCheckedOutConnectionErrors`).
 * Idle connections do not keep the process alive (`allowExitOnIdle`): after SIGTERM the server ends once in-flight
 * queries are done, instead of lingering for pg's 10 s idle timeout (longer if a job ran meanwhile). While the
 * server listens, the listening socket keeps the process alive anyway.
 */
export function createPool(connectionString: string): pg.Pool {
  const pool = new pg.Pool({
    connectionString,
    max: POOL_MAX,
    connectionTimeoutMillis: POOL_CONNECTION_TIMEOUT_MS,
    allowExitOnIdle: true,
    statement_timeout: STATEMENT_TIMEOUT_MS,
    query_timeout: QUERY_TIMEOUT_MS,
    idle_in_transaction_session_timeout: IDLE_IN_TRANSACTION_TIMEOUT_MS,
    keepAlive: true,
    application_name: 'apt-manager',
  })
  pool.on('error', (error) => logError('db_idle_connection_lost', error))
  pool.on('connect', logCheckedOutConnectionErrors)
  return pool
}

const createDb = () =>
  drizzle({ client: createPool(getEnv().DATABASE_URL), schema })

let db: Database | null = null

/** The Drizzle client, created on first use. */
export function getDb(): Database {
  db ??= createDb()
  return db
}
