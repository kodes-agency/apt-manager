// scripts/check-constraints.sql against a real Postgres: clean data lists nothing, and each rule lists the row that
// breaks it. The rules are removed inside a transaction that is rolled back, so old bad rows can be made.
import { readFile } from 'node:fs/promises'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, beforeEach, describe, expect, inject, test } from 'vitest'
import { resetDatabase } from '#/platform/db/reset-database.test-support'

const db = drizzle(inject('databaseUrl'))
const A10_ID = '019b0000-0000-7000-8000-000000000a10'
const ROLLBACK = new Error('rollback')

const CHECKS: ReadonlyArray<readonly [string, string]> = [
  ['stay', 'stay_dates_check'],
  ['access_grant', 'access_grant_window_check'],
  ['check_in', 'check_in_completed_at_check'],
  ['guest_link', 'guest_link_revoked_reason_check'],
  ['registration', 'registration_void_has_reason_check'],
  ['registration', 'registration_reported_has_batch_check'],
]

beforeEach(async () => {
  await resetDatabase(db)
})

afterAll(async () => {
  await resetDatabase(db)
  await db.$client.end()
})

async function listed(
  script: string,
  seed: (tx: typeof db) => Promise<void>,
): Promise<readonly string[]> {
  let rules: string[] = []
  await db
    .transaction(async (tx) => {
      for (const [table, name] of CHECKS) {
        await tx.execute(
          sql.raw(`alter table "${table}" drop constraint "${name}"`),
        )
      }
      await tx.execute(sql`drop index guest_one_lead_per_check_in_uq`)
      await tx.execute(
        sql`alter table guest drop constraint guest_check_in_position_uq`,
      )
      await seed(tx as unknown as typeof db)
      const result = await tx.execute(sql.raw(script.replace(/;\s*$/, '')))
      rules = result.rows.map((row) => String(row.rule))
      throw ROLLBACK
    })
    .catch((error: unknown) => {
      if (error !== ROLLBACK) throw error
    })
  return rules
}

async function loadScript(): Promise<string> {
  return readFile('scripts/check-constraints.sql', 'utf8')
}

describe('scripts/check-constraints.sql', () => {
  test('lists nothing for data that follows every rule', async () => {
    expect(await listed(await loadScript(), async () => undefined)).toEqual([])
  })

  test('lists each old row that breaks a rule, naming the rule', async () => {
    const rules = await listed(await loadScript(), async (tx) => {
      await tx.execute(sql`
        insert into stay (id, beds24_booking_id, beds24_room_id, apartment_id, status, arrival_on, departure_on, beds24_status, beds24_modified_at, last_synced_at)
        values ('s1', 970001, 761494, ${A10_ID}, 'confirmed', '2027-01-13', '2027-01-10', 'confirmed', now(), now())`)
      await tx.execute(
        sql`insert into check_in (id, stay_id, status) values ('c1', 's1', 'completed')`,
      )
      await tx.execute(sql`
        insert into guest (id, stay_id, check_in_id, position, is_lead, entry_method, arrival_on, departure_on) values
          ('g1', 's1', 'c1', 1, true, 'typed', '2027-01-12', '2027-01-10'),
          ('g2', 's1', 'c1', 1, true, 'typed', null, null)`)
      await tx.execute(sql`
        insert into guest_link (id, stay_id, token_hash, expires_at, revoke_reason)
        values ('l1', 's1', 'h1', now(), 'rotated')`)
      await tx.execute(sql`
        insert into registration (id, stay_id, guest_id, apartment_id, place_uin, register_uin, action, status) values
          ('r1', 's1', 'g1', ${A10_ID}, 'x', 'y1', 'NEW', 'void'),
          ('r2', 's1', 'g1', ${A10_ID}, 'x', 'y2', 'NEW', 'exported'),
          ('r3', 's1', 'g1', ${A10_ID}, 'x', 'y3', 'UPD', 'done_in_portal')`)
      await tx.execute(sql`
        insert into access_point (id, apartment_id, name, kind, method) values ('p1', ${A10_ID}, 'door', 'apartment_door', 'provider_code')`)
      await tx.execute(sql`
        insert into access_grant (id, stay_id, access_point_id, apartment_id, provider_key_name, status, starts_at, ends_at)
        values ('a1', 's1', 'p1', ${A10_ID}, 'k1', 'planned', '2027-01-10T12:00:00Z', '2027-01-10T11:59:00Z'),
          ('a2', 's1', 'p1', ${A10_ID}, 'k2', 'expired', '2027-01-10T12:00:00Z', '2027-01-10T12:00:00Z')`)
    })

    expect([...rules].sort()).toEqual(
      [
        'access_grant_window_check',
        'check_in_completed_at_check',
        'guest_check_in_position_uq',
        'guest_link_revoked_reason_check',
        'guest_one_lead_per_check_in_uq',
        'registration_reported_has_batch_check',
        'registration_void_has_reason_check',
        'stay_dates_check',
      ].sort(),
    )
  })
})
