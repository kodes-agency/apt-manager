import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, describe, expect, inject, test } from 'vitest'
import { resetDatabase } from './reset-database.test-support'

const db = drizzle(inject('databaseUrl'))

afterAll(async () => {
  await db.$client.end()
})

async function apartmentRows(): Promise<readonly Record<string, unknown>[]> {
  const result = await db.execute(sql`
    select code, name, beds24_room_id, floor, esti_place_uin, esti_avg_night_price, sort_order
    from apartment order by code`)
  return result.rows
}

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

  test('puts the seeded apartments back as the migration wrote them, whatever a test changed', async () => {
    const seeded = await apartmentRows()
    await db.execute(sql`
      update apartment set name = 'Changed', floor = 4, esti_place_uin = null, esti_avg_night_price = 99.5,
        sort_order = 99
      where code = 'A10'`)
    await db.execute(
      sql`update apartment set esti_place_uin = 'other' where code = 'A11'`,
    )

    await resetDatabase(db)

    expect(await apartmentRows()).toEqual(seeded)
    expect(seeded).toEqual([
      {
        code: 'A10',
        name: 'A10',
        beds24_room_id: 761494,
        floor: 3,
        esti_place_uin: 'СФ-3РФ-1Ц9-А0',
        esti_avg_night_price: null,
        sort_order: 10,
      },
      {
        code: 'A11',
        name: 'A11',
        beds24_room_id: 761495,
        floor: 3,
        esti_place_uin: 'СФ-3РШ-1Ц9-А0',
        esti_avg_night_price: null,
        sort_order: 20,
      },
    ])
  })
})
