// The apartment reader against a real Postgres: the two seeded apartments (migration 0005), in sort order. Other
// test files may change the ЕСТИ columns, so only the fixed facts are compared exactly.
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, expect, inject, test } from 'vitest'
import { getApartmentCode, listApartments } from './apartments'

const db = drizzle(inject('databaseUrl'))

afterAll(async () => {
  await db.$client.end()
})

test('lists the seeded apartments with their settings columns, by sort order', async () => {
  const apartments = await listApartments(db)

  expect(apartments.map((a) => a.code)).toEqual(['A10', 'A11'])
  expect(apartments[0]).toMatchObject({
    id: '019b0000-0000-7000-8000-000000000a10',
    name: 'A10',
    beds24RoomId: 761494,
    sortOrder: 10,
  })
  expect(Object.keys(apartments[0] ?? {}).sort()).toEqual([
    'beds24RoomId',
    'code',
    'estiAvgNightPrice',
    'estiPlaceUin',
    'floor',
    'id',
    'name',
    'sortOrder',
  ])
})

test("reads one apartment's code, or null when there is none or it is unknown", async () => {
  expect(
    await getApartmentCode(db, '019b0000-0000-7000-8000-000000000a11'),
  ).toBe('A11')
  expect(await getApartmentCode(db, null)).toBeNull()
  expect(
    await getApartmentCode(db, '019b0000-0000-7000-8000-0000000000ff'),
  ).toBeNull()
})
