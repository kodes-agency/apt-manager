// One way to empty the database between DB tests, so a new table is cleaned everywhere at once instead of in every
// hand-written truncate list. Apartments stay (the migration seeds the real ones and tests refer to their ids), and the
// owner's sign-in tables stay (only the owner scripts and the auth tests touch them).
//
// Truncating costs about a millisecond per table even when it is empty, and most tests touch only a few tables, so
// one cheap query finds the tables that hold rows and only those (with whatever refers to them) are truncated.
import { sql } from 'drizzle-orm'
import type { AppDb } from './client'

const KEPT_TABLES: ReadonlySet<string> = new Set(['apartment'])
const KEPT_PREFIX = 'auth_'

let tables: readonly string[] | null = null

async function tablesToEmpty(db: AppDb): Promise<readonly string[]> {
  if (tables !== null) return tables
  const result = await db.execute(
    sql`select tablename from pg_tables where schemaname = 'public' order by tablename`,
  )
  tables = result.rows
    .map((row) => String(row.tablename))
    .filter((name) => !KEPT_TABLES.has(name) && !name.startsWith(KEPT_PREFIX))
  return tables
}

/** The names of the tables that hold at least one row, in one round trip. */
async function filledTables(
  db: AppDb,
  names: readonly string[],
): Promise<readonly string[]> {
  const probes = names.map(
    (name) => `select '${name}' as name where exists (select 1 from "${name}")`,
  )
  const result = await db.execute(sql.raw(probes.join(' union all ')))
  return result.rows.map((row) => String(row.name))
}

/** Empties every table the app writes to. Call it in `beforeEach` or `afterEach`. */
export async function resetDatabase(db: AppDb): Promise<void> {
  const filled = await filledTables(db, await tablesToEmpty(db))
  if (filled.length === 0) return
  await db.execute(
    sql.raw(`truncate ${filled.map((name) => `"${name}"`).join(', ')} cascade`),
  )
}
