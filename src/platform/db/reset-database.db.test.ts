import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, describe, expect, inject, test } from 'vitest'
import { resetDatabase } from './reset-database.test-support'

const db = drizzle(inject('databaseUrl'))

afterAll(async () => {
  await db.$client.end()
})

async function count(table: string): Promise<number> {
  const result = await db.execute(
    sql.raw(`select count(*)::int as n from "${table}"`),
  )
  return Number(result.rows.at(0)?.n)
}

describe('resetDatabase', () => {
  test('empties the app tables, also those with rows pointing at each other, and keeps the apartments', async () => {
    const apartments = await count('apartment')
    await db.execute(sql`
      insert into stay (id, beds24_booking_id, beds24_room_id, status, arrival_on, departure_on, beds24_status, beds24_modified_at, last_synced_at)
      values ('reset-test-stay', 98000001, 1, 'confirmed', '2027-01-10', '2027-01-12', 'confirmed', now(), now())`)
    await db.execute(
      sql`insert into check_in (id, stay_id) values ('reset-test-check-in', 'reset-test-stay')`,
    )
    await db.execute(
      sql`insert into setting (key, value) values ('reset.test', '1'::jsonb)`,
    )

    await resetDatabase(db)

    expect(await count('stay')).toBe(0)
    expect(await count('check_in')).toBe(0)
    expect(await count('setting')).toBe(0)
    expect(await count('apartment')).toBe(apartments)
    expect(apartments).toBeGreaterThan(0)
  })
})
