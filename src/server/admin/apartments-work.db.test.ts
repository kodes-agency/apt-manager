// The apartments' ЕСТИ fields on the settings page against a real Postgres: the view, a save, and a refusal in
// field messages. The A10 columns are put back afterwards: other files read them.
import { sql } from 'drizzle-orm'
import { afterAll, afterEach, beforeEach, expect, test } from 'vitest'
import { db } from '#/flows/access-flows.test-support'
import { testServices } from '#/flows/scheduled/jobs.test-support'
import { loadApartmentEstiView, saveApartmentEsti } from './apartments-work'

const NOW = new Date('2027-01-10T12:00:00Z')
const A10_ID = '019b0000-0000-7000-8000-000000000a10'
const services = () => testServices(NOW).services
let saved: Record<string, unknown> = {}

beforeEach(async () => {
  saved =
    (
      await db.execute(
        sql`select esti_place_uin, floor, esti_avg_night_price from apartment where id = ${A10_ID}`,
      )
    ).rows[0] ?? {}
  await db.execute(sql`truncate audit_log`)
})
afterEach(async () => {
  await db.execute(sql`
    update apartment set esti_place_uin = ${saved.esti_place_uin ?? null}, floor = ${saved.floor ?? null},
      esti_avg_night_price = ${saved.esti_avg_night_price ?? null} where id = ${A10_ID}`)
})
afterAll(async () => {
  await db.execute(sql`truncate audit_log`)
  await db.$client.end()
})

test('shows each apartment with its ЕСТИ fields and saves them', async () => {
  await db.execute(
    sql`update apartment set esti_place_uin = null, floor = null, esti_avg_night_price = null where id = ${A10_ID}`,
  )
  const result = await saveApartmentEsti(services(), A10_ID, {
    estiPlaceUin: 'P77',
    floor: '3',
    estiAvgNightPrice: '85.5',
  })

  expect(result).toEqual({ ok: true, changed: 3 })
  const view = await loadApartmentEstiView(services())
  expect(view.map((a) => a.code)).toEqual(['A10', 'A11'])
  expect(view[0]).toEqual({
    id: A10_ID,
    code: 'A10',
    estiPlaceUin: 'P77',
    floor: 3,
    estiAvgNightPrice: '85.50',
  })
})

test('a bad value comes back as a field message and an unknown apartment as not found', async () => {
  const bad = await saveApartmentEsti(services(), A10_ID, {
    estiPlaceUin: 'P77',
    floor: 'top',
    estiAvgNightPrice: '',
  })
  expect(bad).toMatchObject({ ok: false, kind: 'invalid' })
  expect(bad.ok ? {} : Object.keys(bad.issues)).toEqual(['floor'])

  expect(
    await saveApartmentEsti(services(), 'nope', {
      estiPlaceUin: '',
      floor: '',
      estiAvgNightPrice: '',
    }),
  ).toEqual({ ok: false, kind: 'not_found', issues: {} })
})
