// A throwaway database on a local Postgres with the real migrations applied.
// Server: TEST_DATABASE_ADMIN_URL (default: the local server as the current OS user).
import { userInfo } from 'node:os'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'

const ADMIN_URL =
  process.env.TEST_DATABASE_ADMIN_URL ?? 'postgres://localhost:5432/postgres'

export interface TestDatabase {
  readonly url: string
  drop: () => Promise<void>
}

async function adminQuery(sql: string): Promise<void> {
  const client = new pg.Client({ connectionString: ADMIN_URL })
  await client.connect()
  try {
    await client.query(sql)
  } finally {
    await client.end()
  }
}

export async function createTestDatabase(): Promise<TestDatabase> {
  const name = `apt_manager_test_${process.pid}_${Date.now()}`
  await adminQuery(`create database "${name}"`)
  const url = new URL(ADMIN_URL)
  url.pathname = `/${name}`
  // Spell out the user, so a process started without $USER (the e2e server) can connect too.
  if (url.username === '') url.username = userInfo().username

  const db = drizzle(url.toString())
  try {
    await migrate(db, { migrationsFolder: 'drizzle' })
  } finally {
    await db.$client.end()
  }
  return {
    url: url.toString(),
    drop: () => adminQuery(`drop database if exists "${name}" with (force)`),
  }
}
