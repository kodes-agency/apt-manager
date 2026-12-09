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

const NAME_PREFIX = 'apt_manager_test_'
/** A run that was killed leaves its database behind; one this old cannot belong to a run still going. */
export const STALE_AFTER_MS = 6 * 60 * 60 * 1000

async function adminQuery(sql: string): Promise<readonly pg.QueryResultRow[]> {
  const client = new pg.Client({ connectionString: ADMIN_URL })
  await client.connect()
  try {
    return (await client.query(sql)).rows
  } finally {
    await client.end()
  }
}

/**
 * The names (`apt_manager_test_<pid>_<ms>`, the milliseconds being when the run created it) whose creation time is
 * more than `maxAgeMs` before `now`. A name that does not follow the pattern is never listed.
 */
export function staleDatabaseNames(
  names: readonly string[],
  now: number,
  maxAgeMs: number,
): readonly string[] {
  return names.filter((name) => {
    const match = /^apt_manager_test_\d+_(\d+)$/.exec(name)
    return match !== null && now - Number(match[1]) > maxAgeMs
  })
}

/**
 * Drops each name in turn. A leftover that cannot be dropped (owned by another role, or connected to between the check
 * and the drop) must not stop this run from creating its own database: the failure is reported with its reason, and
 * the next name is tried.
 */
export async function dropStaleDatabases(
  names: readonly string[],
  drop: (name: string) => Promise<void>,
  report: (line: string) => void,
): Promise<void> {
  for (const name of names) {
    try {
      await drop(name)
    } catch (error: unknown) {
      const reason = error instanceof Error ? error.message : String(error)
      report(`could not drop the stale test database ${name}: ${reason}\n`)
    }
  }
}

/**
 * Drops the leftovers of killed runs: by the age in the name, and only those nobody is connected to right now, so a
 * database another run on this machine is using is never touched.
 */
async function dropStaleTestDatabases(): Promise<void> {
  const rows = await adminQuery(
    `select d.datname from pg_database d
     join pg_stat_database s on s.datid = d.oid
     where d.datname like '${NAME_PREFIX.replaceAll('_', '\\_')}%' and s.numbackends = 0`,
  )
  const names = rows.map((row) => String(row.datname))
  await dropStaleDatabases(
    staleDatabaseNames(names, Date.now(), STALE_AFTER_MS),
    async (name) => {
      await adminQuery(`drop database if exists "${name}"`)
    },
    (line) => process.stderr.write(line),
  )
}

export async function createTestDatabase(): Promise<TestDatabase> {
  await dropStaleTestDatabases()
  const name = `${NAME_PREFIX}${process.pid}_${Date.now()}`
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
    drop: async () => {
      await adminQuery(`drop database if exists "${name}" with (force)`)
    },
  }
}
