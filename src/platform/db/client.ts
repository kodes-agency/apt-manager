import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { getEnv } from '#/platform/env'
import { logError } from '#/platform/log'
import * as authSchema from './auth-schema'
import * as appSchema from './schema'

const schema = { ...appSchema, ...authSchema }

type Database = ReturnType<typeof createDb>

/**
 * The connection pool. An idle connection that drops (Postgres restart, proxy reset) is reported as an `error`
 * event on the pool; without a listener Node would end the process. The next query opens a new connection.
 */
export function createPool(connectionString: string): pg.Pool {
  const pool = new pg.Pool({ connectionString })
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
