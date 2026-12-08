// The access point form's guide choice against a real Postgres: a guide of another apartment, or an apartment's guide
// on a building-wide point, is refused (guests of the point would never see it); shared guides always fit.
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, expect, test } from 'vitest'
import { db } from '#/flows/access-flows.test-support'
import { testServices } from '#/flows/scheduled/jobs.test-support'
import { newId } from '#/shared/ids'
import { loadAccessPointsView, saveAccessPoint } from './access-points-work'

const NOW = new Date('2027-01-10T12:00:00Z')
const A10_ID = '019b0000-0000-7000-8000-000000000a10'
const A11_ID = '019b0000-0000-7000-8000-000000000a11'
const services = () => testServices(NOW).services

const point = {
  apartmentId: A10_ID,
  name: 'Door',
  kind: 'apartment_door',
  method: 'instructions',
  providerDeviceId: null,
  instructions: { en: 'Push', bg: 'Бутнете' },
  role: 'primary',
  showFrom: 'always',
  active: true,
  sortOrder: 1,
} as const

async function guideRow(slug: string, apartmentId: string | null) {
  const id = newId()
  await db.execute(sql`
    insert into guide (id, slug, title, category, apartment_id)
    values (${id}, ${slug}, ${JSON.stringify({ en: slug, bg: '' })}::jsonb, 'entrance', ${apartmentId})`)
  return id
}

const WRONG = {
  ok: false,
  kind: 'invalid',
  issues: { guideId: expect.stringContaining('shared guide') },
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

test('the view tells the form each guide apartment', async () => {
  const id = await guideRow('a11-door', A11_ID)
  const view = await loadAccessPointsView(services())
  expect(view.guides).toEqual([
    expect.objectContaining({ id, apartmentId: A11_ID }),
  ])
})

test("a point takes a shared guide and its own apartment's guide", async () => {
  const shared = await guideRow('shared', null)
  const own = await guideRow('a10-door', A10_ID)
  expect(
    (await saveAccessPoint(services(), null, { ...point, guideId: shared })).ok,
  ).toBe(true)
  expect(
    (await saveAccessPoint(services(), null, { ...point, guideId: own })).ok,
  ).toBe(true)
})

test("another apartment's guide is refused on create and on edit", async () => {
  const other = await guideRow('a11-door', A11_ID)
  expect(
    await saveAccessPoint(services(), null, { ...point, guideId: other }),
  ).toEqual(WRONG)
  const made = await saveAccessPoint(services(), null, point)
  if (!made.ok) throw new Error(made.kind)
  expect(
    await saveAccessPoint(services(), made.id, { ...point, guideId: other }),
  ).toEqual(WRONG)
})

test('a building-wide point takes shared guides only', async () => {
  const own = await guideRow('a10-door', A10_ID)
  const shared = await guideRow('shared', null)
  const building = { ...point, apartmentId: null, kind: 'building_entrance' }
  expect(
    await saveAccessPoint(services(), null, { ...building, guideId: own }),
  ).toEqual(WRONG)
  expect(
    (await saveAccessPoint(services(), null, { ...building, guideId: shared }))
      .ok,
  ).toBe(true)
})
