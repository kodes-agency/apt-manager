// scripts/check-constraints.sql against a real Postgres: clean data lists nothing, and each rule lists the row that
// breaks it. The rules are removed inside a transaction that is rolled back, so old bad rows can be made.
import { readFile } from 'node:fs/promises'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, beforeEach, describe, expect, inject, test } from 'vitest'
import { resetDatabase } from '#/platform/db/reset-database.test-support'
import { insertStay } from '../test/support/insert-stay'

const db = drizzle(inject('databaseUrl'))
const A10_ID = '019b0000-0000-7000-8000-000000000a10'
const ROLLBACK = new Error('rollback')

const CHECKS: ReadonlyArray<readonly [string, string]> = [
  ['stay', 'stay_dates_check'],
  ['access_grant', 'access_grant_window_check'],
  ['check_in', 'check_in_completed_at_check'],
  ['guest_link', 'guest_link_revoked_reason_check'],
  ['guide_block', 'guide_block_type_check'],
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
  return (await listedRows(script, seed)).map((row) => row.rule)
}

interface ListedRow {
  readonly rule: string
  readonly row_id: string
  readonly detail: string
}

async function listedRows(
  script: string,
  seed: (tx: typeof db) => Promise<void>,
): Promise<readonly ListedRow[]> {
  let rows: ListedRow[] = []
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
      rows = result.rows.map((row) => ({
        rule: String(row.rule),
        row_id: String(row.row_id),
        detail: String(row.detail),
      }))
      throw ROLLBACK
    })
    .catch((error: unknown) => {
      if (error !== ROLLBACK) throw error
    })
  return rows
}

async function loadScript(): Promise<string> {
  return readFile('scripts/check-constraints.sql', 'utf8')
}

describe('scripts/check-constraints.sql', () => {
  test('lists nothing for data that follows every rule', async () => {
    expect(await listed(await loadScript(), async () => undefined)).toEqual([])
  })

  test('accepts existing guide types and both new directions blocks, and flags an unknown one', async () => {
    const rows = await listedRows(await loadScript(), async (tx) => {
      await tx.execute(sql`
        insert into guide (id,slug,title,category) values ('guide-1','entrance','{}','entrance')`)
      await tx.execute(sql`
        insert into guide_block(id,guide_id,type,content) values
          ('text','guide-1','text','{}'),
          ('arrival','guide-1','arrival','{}'),
          ('door','guide-1','door','{}'),
          ('unknown','guide-1','invalid','{}')`)
    })
    expect(rows).toEqual([
      {
        rule: 'guide_block_type_check',
        row_id: 'unknown',
        detail: 'unrecognised block type',
      },
    ])
  })

  test('lists each old row that breaks a rule, naming the rule', async () => {
    const rules = await listed(await loadScript(), async (tx) => {
      await insertStay(tx, {
        id: 's1',
        beds24BookingId: 970_001,
        arrivalOn: '2027-01-13',
        departureOn: '2027-01-10',
      })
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

  test('lists a time override stored for another Sofia day than the booked one, side by side', async () => {
    const rows = await listedRows(await loadScript(), async (tx) => {
      await insertStay(tx, {
        id: 'off-day',
        beds24BookingId: 970_002,
        arrivalOn: '2027-01-10',
        departureOn: '2027-01-13',
        timesOverridden: true,
      })
      await insertStay(tx, {
        id: 'on-day',
        beds24BookingId: 970_003,
        arrivalOn: '2027-01-10',
        departureOn: '2027-01-13',
        timesOverridden: true,
      })
      await insertStay(tx, {
        id: 'not-overridden',
        beds24BookingId: 970_004,
        arrivalOn: '2027-01-10',
        departureOn: '2027-01-13',
      })
      // A cancelled stay and a purged one never open a door nor go to ЕСТИ again: nothing to fix.
      await insertStay(tx, {
        id: 'cancelled',
        beds24BookingId: 970_005,
        arrivalOn: '2027-01-10',
        departureOn: '2027-01-13',
        timesOverridden: true,
      })
      await insertStay(tx, {
        id: 'purged',
        beds24BookingId: 970_006,
        arrivalOn: '2027-01-10',
        departureOn: '2027-01-13',
        timesOverridden: true,
      })
      await tx.execute(sql`
        update stay set status = 'cancelled', beds24_status = 'cancelled' where id = 'cancelled'`)
      await tx.execute(sql`
        update stay set purged_at = '2027-02-01T00:00:00Z' where id = 'purged'`)
      // Sofia is UTC+2 in January: 23:30 UTC is 01:30 the next day, 22:30 UTC is 00:30 the next day.
      await tx.execute(sql`
        update stay set check_in_at = '2027-01-10T23:30:00Z', check_out_at = '2027-01-13T22:30:00Z'
        where id in ('off-day', 'not-overridden', 'cancelled', 'purged')`)
      await tx.execute(sql`
        update stay set check_in_at = '2027-01-10T08:00:00Z', check_out_at = '2027-01-12T22:30:00Z'
        where id = 'on-day'`)
    })

    expect(rows).toEqual([
      {
        rule: 'stay_override_on_booked_day',
        row_id: 'off-day',
        detail:
          'the check-in override is stored for 2027-01-11, booked 2027-01-10',
      },
      {
        rule: 'stay_override_on_booked_day',
        row_id: 'off-day',
        detail:
          'the check-out override is stored for 2027-01-14, booked 2027-01-13',
      },
    ])
  })
})
