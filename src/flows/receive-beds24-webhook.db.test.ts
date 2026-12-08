// The /webhooks/beds24 handler through the real wiring (settings from the settings table, apply-booking, owner alerts)
// against a real Postgres, with the fake booking source standing in for the Beds24 parser.
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { db } from './access-flows.test-support'
import { openRows } from './alert-flows.test-support'
import { receiveBeds24Webhook } from './receive-beds24-webhook'
import {
  WEBHOOK_SECRET,
  bookingSnapshot,
  putSetting,
  resetJobTables,
  stayIdOfBooking,
  testServices,
} from './scheduled/jobs.test-support'

const NOW = new Date('2027-01-03T10:00:00Z')

beforeEach(resetJobTables)
afterAll(async () => {
  await resetJobTables()
  await db.$client.end()
})

async function linkCount(stayId: string): Promise<number> {
  const result = await db.execute(
    sql`select count(*)::int as n from guest_link where stay_id = ${stayId}`,
  )
  return Number(result.rows.at(0)?.n)
}

function setUp(
  over: Parameters<typeof testServices>[1] = {},
  booking = bookingSnapshot(),
) {
  const t = testServices(NOW, over)
  t.source.seed(booking)
  const recordSummary = vi.fn(() => Promise.resolve())
  const send = (secret = WEBHOOK_SECRET) =>
    receiveBeds24Webhook(
      t.source.webhookRequest(booking.bookingId, secret),
      t.services,
      { recordSummary },
    )
  return { booking, send, recordSummary }
}

describe('receiveBeds24Webhook', () => {
  test('a wrong secret answers 401, applies nothing and records no summary', async () => {
    const { booking, send, recordSummary } = setUp()
    const response = await send('wrong')
    expect(response.status).toBe(401)
    expect(await stayIdOfBooking(booking.bookingId)).toBeNull()
    expect(recordSummary).not.toHaveBeenCalled()
  })

  test('a booking is applied with a guest link and answered 200; the P0 summary is still recorded', async () => {
    const { booking, send, recordSummary } = setUp()
    const response = await send()
    expect(response.status).toBe(200)
    const stayId = await stayIdOfBooking(booking.bookingId)
    expect(stayId).not.toBeNull()
    expect(await linkCount(String(stayId))).toBe(1)
    expect(recordSummary).toHaveBeenCalledTimes(1)
  })

  test('a booking in the virtual room raises the urgent unassigned alert at once', async () => {
    const { send } = setUp({}, bookingSnapshot({ roomId: 761531 }))
    expect((await send()).status).toBe(200)
    expect((await openRows()).map((r) => [r.kind, r.severity])).toEqual([
      ['stay_unassigned', 'urgent'],
    ])
  })

  test('a booking in an unknown room is ignored; its alert is derived on the alert-check run, not here', async () => {
    const { booking, send } = setUp({}, bookingSnapshot({ roomId: 4242 }))
    expect((await send()).status).toBe(200)
    expect(await stayIdOfBooking(booking.bookingId)).toBeNull()
    expect(await openRows()).toEqual([])
  })

  test('settings are read per request (a newly listed virtual room)', async () => {
    await putSetting('beds24.virtual_room_ids', [761531, 5555])
    const { send } = setUp({}, bookingSnapshot({ roomId: 5555 }))
    expect((await send()).status).toBe(200)
    expect((await openRows()).map((r) => r.kind)).toEqual(['stay_unassigned'])
  })

  test('without GUEST_ORIGIN the stay is applied but no link is issued (never on the admin origin)', async () => {
    const { booking, send } = setUp({ guestOrigin: null })
    expect((await send()).status).toBe(200)
    const stayId = await stayIdOfBooking(booking.bookingId)
    expect(stayId).not.toBeNull()
    expect(await linkCount(String(stayId))).toBe(0)
  })

  test('a same-second tie is read with the short-budget source (linkWriter), not the full one (D7)', async () => {
    const booking = bookingSnapshot()
    const t = testServices(NOW)
    const linkWriterReads: number[] = []
    const services = {
      ...t.services,
      linkWriter: () => ({
        getBooking: (bookingId: number) => {
          linkWriterReads.push(bookingId)
          return t.source.getBooking(bookingId)
        },
        writeGuestLink: t.source.writeGuestLink,
      }),
    }
    const send = () =>
      receiveBeds24Webhook(
        t.source.webhookRequest(booking.bookingId, WEBHOOK_SECRET),
        services,
      )
    t.source.seed(booking)
    expect((await send()).status).toBe(200)
    // Another body inside the same Beds24 second.
    t.source.seed({ ...booking, numAdult: 3 })

    expect((await send()).status).toBe(200)

    expect(linkWriterReads).toEqual([booking.bookingId])
    expect(
      t.source.calls().filter((c) => c.method === 'getBooking'),
    ).toHaveLength(1)
  })
})
