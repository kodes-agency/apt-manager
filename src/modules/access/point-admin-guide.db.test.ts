// An access point's guide link (phase 2) against a real Postgres: set, changed and cleared with the `guide_id` field
// name in the audit row, and an unknown guide refused as such (not as an unknown apartment).
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, beforeEach, expect, inject, test } from 'vitest'
import { createFieldCipher } from '#/platform/crypto/field-encryption'
import { newId } from '#/shared/ids'
import {
  createAccessPoint,
  listAccessPointRecords,
  updateAccessPoint,
} from './point-admin'

const db = drizzle(inject('databaseUrl'))
const cipher = createFieldCipher({
  current: 'v1',
  keys: { v1: Buffer.alloc(32, 7) },
})

const entrance = {
  apartmentId: null,
  name: 'Gate',
  kind: 'building_entrance',
  method: 'instructions',
  providerDeviceId: null,
  instructions: { en: 'Ring 10', bg: 'Звънец 10' },
  role: 'primary',
  showFrom: 'always',
  active: true,
  sortOrder: 1,
} as const

async function guideRow(slug: string): Promise<string> {
  const id = newId()
  await db.execute(sql`
    insert into guide (id, slug, title, category) values (${id}, ${slug}, ${JSON.stringify({ en: slug, bg: '' })}::jsonb, 'entrance')`)
  return id
}

async function changedFields(): Promise<unknown[]> {
  const rows = await db.execute(
    sql`select details from audit_log where action = 'access_point_changed' order by at, id`,
  )
  return rows.rows.map((row) => (row.details as { fields: unknown }).fields)
}

beforeEach(async () => {
  await db.execute(sql`truncate access_grant, access_point, audit_log cascade`)
  await db.execute(sql`delete from guide`)
})
afterAll(async () => {
  await db.execute(sql`truncate access_grant, access_point, audit_log cascade`)
  await db.execute(sql`delete from guide`)
  await db.$client.end()
})

test('a point links a guide, changes it and clears it; each change names guide_id', async () => {
  const first = await guideRow('the-gate')
  const second = await guideRow('the-keypad')
  const made = await createAccessPoint(db, cipher, {
    ...entrance,
    guideId: first,
  })
  if (!made.ok) throw new Error(made.error.kind)
  expect((await listAccessPointRecords(db))[0]?.guideId).toBe(first)

  await updateAccessPoint(db, cipher, made.value.id, {
    ...entrance,
    guideId: second,
  })
  await updateAccessPoint(db, cipher, made.value.id, {
    ...entrance,
    guideId: null,
  })

  expect((await listAccessPointRecords(db))[0]?.guideId).toBeNull()
  const fields = await changedFields()
  expect(fields[0]).toContain('guide_id')
  expect(fields.slice(1)).toEqual([['guide_id'], ['guide_id']])
})

test('a point without a guide (an older form) saves as before', async () => {
  const made = await createAccessPoint(db, cipher, entrance)
  expect(made.ok).toBe(true)
  expect((await listAccessPointRecords(db))[0]?.guideId).toBeNull()
  expect(await changedFields()).toEqual([
    expect.not.arrayContaining(['guide_id']),
  ])
})

test('an unknown guide is refused as an unknown guide', async () => {
  expect(
    await createAccessPoint(db, cipher, { ...entrance, guideId: newId() }),
  ).toEqual({ ok: false, error: { kind: 'unknown_guide' } })
})
