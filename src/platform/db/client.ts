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
 * The connection pool. An idle connection that drops (Postgres restart, proxy reset) is reported as an `error`
 * event on the pool; without a listener Node would end the process. The next query opens a new connection.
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
  })
  pool.on('error', (error) => logError('db_idle_connection_lost', error))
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
