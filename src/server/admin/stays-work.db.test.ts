// The reads behind the stays list and the stay page: not-found answers, the settings times the override form starts
// from, the audited register and the code message without a code.
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, expect, test } from 'vitest'
import { auditRows, db, insertStay } from '#/flows/access-flows.test-support'
import {
  putStayTimes,
  resetJobTables,
  testServices,
} from '#/flows/scheduled/jobs.test-support'
import {
  loadCodeMessageFor,
  loadGuestRegister,
  loadStayPage,
  loadStaysList,
  loadWebhookSummary,
} from './stays-work'

const NOW = new Date('2027-01-09T12:00:00Z')
const UNKNOWN = '019b0000-0000-7000-8000-00000000dead'

beforeEach(async () => {
  await resetJobTables()
  await putStayTimes()
})
afterAll(async () => {
  await resetJobTables()
  await db.$client.end()
})

test('the stay page: unknown is not_found; a stay comes with the settings times and SwitchBot state', async () => {
  const { services } = testServices(NOW)
  expect(await loadStayPage(services, UNKNOWN)).toEqual({ kind: 'not_found' })
  const stay = await insertStay()
  const page = await loadStayPage(services, stay.id)
  expect(page).toMatchObject({
    kind: 'ok',
    defaults: { checkInTime: '15:00', checkOutTime: '11:00' },
    accessConfigured: true,
    detail: { stay: { id: stay.id } },
  })
})

test('the list answers the filter it was asked for, with the stays of that filter only', async () => {
  const upcoming = await insertStay({
    arrivalOn: '2027-01-10',
    departureOn: '2027-01-12',
  })
  const past = await insertStay({
    arrivalOn: '2027-01-02',
    departureOn: '2027-01-04',
  })
  const { services } = testServices(NOW)

  const current = await loadStaysList(services, 'current')
  const older = await loadStaysList(services, 'past')

  expect(current).toMatchObject({ filter: 'current', today: '2027-01-09' })
  expect(current.stays.map((s) => s.id)).toEqual([upcoming.id])
  expect(older.filter).toBe('past')
  expect(older.stays.map((s) => s.id)).toEqual([past.id])
  expect(current.stays[0]).toMatchObject({
    apartmentCode: 'A10',
    arrivalOn: '2027-01-10',
    departureOn: '2027-01-12',
    status: 'confirmed',
  })
})

test('the register is audited; an unknown stay is not_found and audits nothing', async () => {
  const { services } = testServices(NOW)
  expect(await loadGuestRegister(services, UNKNOWN)).toEqual({
    kind: 'not_found',
  })
  const stay = await insertStay()
  expect(await loadGuestRegister(services, stay.id)).toEqual({
    kind: 'ok',
    guests: [],
  })
  expect(await auditRows()).toEqual([
    { action: 'guest_data_viewed', details: { guestCount: 0 } },
  ])
})

test('the code message without a working code is no_code', async () => {
  const stay = await insertStay()
  expect(await loadCodeMessageFor(testServices(NOW).services, stay.id)).toEqual(
    { kind: 'no_code' },
  )
})

test('the phase 0 webhook summary counts the stored webhooks and gives the last arrival', async () => {
  const { services } = testServices(NOW)
  await db.execute(sql`truncate beds24_webhook_event`)
  expect(await loadWebhookSummary(services)).toEqual({
    events: 0,
    lastAt: null,
  })
  await db.execute(sql`
    insert into beds24_webhook_event (received_at, booking_id, field_names) values
      ('2027-01-08T10:00:00Z', 1, '{}'), ('2027-01-09T11:30:00Z', 2, '{}'), ('2027-01-07T09:00:00Z', 3, '{}')`)

  expect(await loadWebhookSummary(services)).toEqual({
    events: 3,
    lastAt: '2027-01-09T11:30:00.000Z',
  })
  await db.execute(sql`truncate beds24_webhook_event`)
})
