import { describe, expect, test } from 'vitest'
import type { BookingSnapshot } from '#/modules/stays'
import { WEBHOOK_SECRET_HEADER } from '#/integrations/beds24/webhook'
import { createFakeBookingSource } from './booking-source'

const BASE: BookingSnapshot = {
  bookingId: 81000001,
  masterId: null,
  propertyId: 369898,
  roomId: 761494,
  status: 'confirmed',
  subStatus: null,
  arrival: '2027-01-10',
  departure: '2027-01-12',
  numAdult: 2,
  numChild: 0,
  leadName: 'Ivana Petrova',
  channel: 'airbnb',
  otaReference: 'HMABC12345',
  modifiedAt: new Date('2026-12-07T10:00:00Z'),
  guestLinkItem: null,
}
const OLD: BookingSnapshot = {
  ...BASE,
  bookingId: 81000002,
  departure: '2026-12-01',
  arrival: '2026-11-28',
  modifiedAt: new Date('2026-11-01T10:00:00Z'),
}
const URL_TEXT = 'https://apt.example.test/s/abc'

describe('createFakeBookingSource', () => {
  test('lists seeded bookings changed since and departing from the given day', async () => {
    const fake = createFakeBookingSource({ bookings: [BASE, OLD] })
    const result = await fake.listChanged({
      modifiedSince: new Date('2026-12-01T00:00:00Z'),
      departureFrom: '2026-12-06',
    })
    expect(result).toEqual({
      ok: true,
      value: { snapshots: [BASE], invalid: [] },
    })
    const all = await fake.listChanged({
      modifiedSince: new Date('2026-01-01T00:00:00Z'),
      departureFrom: '2026-01-01',
    })
    expect(all.ok && all.value.snapshots.length).toBe(2)
  })

  test('getBooking returns a seeded booking or null', async () => {
    const fake = createFakeBookingSource({ bookings: [BASE] })
    expect(await fake.getBooking(81000001)).toEqual({ ok: true, value: BASE })
    expect(await fake.getBooking(1)).toEqual({ ok: true, value: null })
  })

  test('seed adds or replaces a booking', async () => {
    const fake = createFakeBookingSource()
    fake.seed(BASE)
    fake.seed({ ...BASE, status: 'cancelled' })
    expect(fake.bookings()).toEqual([{ ...BASE, status: 'cancelled' }])
  })

  test('writeGuestLink creates an item, then updates the same one, and records both writes', async () => {
    const fake = createFakeBookingSource({ bookings: [BASE] })
    const created = await fake.writeGuestLink({
      bookingId: 81000001,
      infoItemId: null,
      url: URL_TEXT,
    })
    expect(created).toEqual({ ok: true, value: { infoItemId: 1000 } })
    const updated = await fake.writeGuestLink({
      bookingId: 81000001,
      infoItemId: 1000,
      url: `${URL_TEXT}2`,
    })
    expect(updated).toEqual({ ok: true, value: { infoItemId: 1000 } })
    const read = await fake.getBooking(81000001)
    expect(read.ok && read.value?.guestLinkItem).toEqual({
      id: 1000,
      text: `${URL_TEXT}2`,
    })
    expect(fake.writtenLinks()).toEqual([
      { bookingId: 81000001, infoItemId: 1000, url: URL_TEXT, created: true },
      {
        bookingId: 81000001,
        infoItemId: 1000,
        url: `${URL_TEXT}2`,
        created: false,
      },
    ])
  })

  test('updating an item Beds24 no longer has, or writing to an unknown booking, is rejected', async () => {
    const fake = createFakeBookingSource({ bookings: [BASE] })
    expect(
      await fake.writeGuestLink({
        bookingId: 81000001,
        infoItemId: 77,
        url: URL_TEXT,
      }),
    ).toMatchObject({ ok: false, error: { kind: 'rejected' } })
    expect(
      await fake.writeGuestLink({
        bookingId: 5,
        infoItemId: null,
        url: URL_TEXT,
      }),
    ).toMatchObject({ ok: false, error: { kind: 'rejected' } })
    expect(fake.writtenLinks()).toEqual([])
  })

  test('a write without an id adopts the GUESTLINK item already there, like the adapter', async () => {
    const fake = createFakeBookingSource({
      bookings: [{ ...BASE, guestLinkItem: { id: 555, text: 'older' } }],
    })
    expect(
      await fake.writeGuestLink({
        bookingId: 81000001,
        infoItemId: null,
        url: URL_TEXT,
      }),
    ).toEqual({ ok: true, value: { infoItemId: 555 } })
    expect(fake.writtenLinks()).toEqual([
      { bookingId: 81000001, infoItemId: 555, url: URL_TEXT, created: false },
    ])
    expect(fake.calls().map((c) => c.method)).toEqual(['writeGuestLink'])
  })

  test('failNext scripts one failure per call, in order, then works again', async () => {
    const fake = createFakeBookingSource({ bookings: [BASE] })
    fake.failNext('getBooking', { kind: 'network', detail: 'down' })
    fake.failNext('getBooking', { kind: 'rate_limited', detail: 'slow' })
    expect(await fake.getBooking(81000001)).toMatchObject({
      ok: false,
      error: { kind: 'network' },
    })
    expect(await fake.getBooking(81000001)).toMatchObject({
      ok: false,
      error: { kind: 'rate_limited' },
    })
    expect((await fake.getBooking(81000001)).ok).toBe(true)
  })

  test('a scripted write failure records no write', async () => {
    const fake = createFakeBookingSource({ bookings: [BASE] })
    fake.failNext('writeGuestLink', { kind: 'unauthorized', detail: 'x' })
    const result = await fake.writeGuestLink({
      bookingId: 81000001,
      infoItemId: null,
      url: URL_TEXT,
    })
    expect(result.ok).toBe(false)
    expect(fake.writtenLinks()).toEqual([])
  })

  test('records every call', async () => {
    const fake = createFakeBookingSource({ bookings: [BASE] })
    await fake.getBooking(81000001)
    await fake.listChanged({
      modifiedSince: new Date('2026-12-01T00:00:00Z'),
      departureFrom: '2026-12-01',
    })
    expect(fake.calls().map((c) => c.method)).toEqual([
      'getBooking',
      'listChanged',
    ])
  })

  test('parseWebhook checks the secret, then returns the seeded booking named in the body', async () => {
    const fake = createFakeBookingSource({
      bookings: [BASE],
      webhookSecret: 'secret',
    })
    expect(
      await fake.parseWebhook(fake.webhookRequest(81000001, 'secret')),
    ).toEqual({ ok: true, value: BASE })
    expect(
      await fake.parseWebhook(fake.webhookRequest(81000001, 'wrong')),
    ).toMatchObject({ ok: false, error: { kind: 'unauthorized' } })
    expect(
      await fake.parseWebhook(fake.webhookRequest(42, 'secret')),
    ).toMatchObject({ ok: false, error: { kind: 'invalid_body' } })
  })

  test('a webhook body that is not JSON is an invalid body, not a throw', async () => {
    const fake = createFakeBookingSource({ bookings: [BASE] })
    const request = new Request('https://fake.test/webhooks/beds24', {
      method: 'POST',
      headers: { [WEBHOOK_SECRET_HEADER]: 'fake-secret' },
      body: 'not json',
    })
    expect(await fake.parseWebhook(request)).toMatchObject({
      ok: false,
      error: { kind: 'invalid_body' },
    })
  })

  test('the webhook request uses the real header name', () => {
    const fake = createFakeBookingSource()
    const request = fake.webhookRequest(1, 'secret')
    expect(request.headers.get(WEBHOOK_SECRET_HEADER)).toBe('secret')
  })

  test('failNextWebhook scripts a webhook failure', async () => {
    const fake = createFakeBookingSource({ bookings: [BASE] })
    fake.failNextWebhook({ kind: 'invalid_body', detail: 'x' })
    expect(
      await fake.parseWebhook(fake.webhookRequest(81000001, 'fake-secret')),
    ).toMatchObject({ ok: false, error: { kind: 'invalid_body' } })
  })
})
