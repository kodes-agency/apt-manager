import { drizzle } from 'drizzle-orm/node-postgres'
import { getEnv } from '#/platform/env'
import * as schema from './schema'

type Database = ReturnType<typeof createDb>

const createDb = () => drizzle(getEnv().DATABASE_URL, { schema })

let db: Database | null = null

/** The Drizzle client, created on first use. */
export function getDb(): Database {
  db ??= createDb()
  return db
}
