// One way to empty the database between DB tests, so a new table is cleaned everywhere at once instead of in every
// hand-written truncate list. Apartments stay (the migration seeds the real ones and tests refer to their ids), but
// their editable columns go back to the seed values, so a floor or place id one test changed never leaks into the
// next file. The owner's sign-in tables stay (only the owner scripts and the auth tests touch them).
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

/**
 * The two apartments as migration 0005 seeds them (drizzle/0005_audit_append_only_and_apartments.sql). Only rows that
 * differ are written, so a reset after a test that left them alone costs one cheap statement.
 */
async function restoreSeededApartments(db: AppDb): Promise<void> {
  await db.execute(sql`
    update apartment as a
    set code = s.code, name = s.name, beds24_room_id = s.beds24_room_id, floor = s.floor,
      esti_place_uin = s.esti_place_uin, esti_avg_night_price = s.esti_avg_night_price, sort_order = s.sort_order, wifi_enc = null
    from (values
      ('019b0000-0000-7000-8000-000000000a10', 'A10', 'A10', 761494, 3, 'СФ-3РФ-1Ц9-А0', null::numeric, 10),
      ('019b0000-0000-7000-8000-000000000a11', 'A11', 'A11', 761495, 3, 'СФ-3РШ-1Ц9-А0', null::numeric, 20)
    ) as s (id, code, name, beds24_room_id, floor, esti_place_uin, esti_avg_night_price, sort_order)
    where a.id = s.id
      and (a.wifi_enc is not null or (a.code, a.name, a.beds24_room_id, a.floor, a.esti_place_uin, a.esti_avg_night_price, a.sort_order)
        is distinct from
        (s.code, s.name, s.beds24_room_id, s.floor, s.esti_place_uin, s.esti_avg_night_price, s.sort_order))`)
}

/** Empties every table the app writes to and restores the seeded apartments. Call it in `beforeEach` or `afterEach`. */
export async function resetDatabase(db: AppDb): Promise<void> {
  await restoreSeededApartments(db)
  const filled = await filledTables(db, await tablesToEmpty(db))
  if (filled.length === 0) return
  await db.execute(
    sql.raw(`truncate ${filled.map((name) => `"${name}"`).join(', ')} cascade`),
  )
}
