// The phase-1 Beds24 webhook against a real Postgres and the fake booking source: results (decision 65; the route
// maps them to HTTP) and what is stored behind each. The webhook is a signal: what is applied is the booking read
// back from Beds24, never the posted body.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import type { BookingSnapshot } from '#/modules/stays'
import { ok } from '#/shared/result'
import {
  WEBHOOK_SECRET,
  applyDeps,
  at,
  captureLogs,
  db,
  eventsOf,
  fakeSource,
  linksOf,
  newBookingId,
  resetTables,
  snapshot,
  stayIdOf,
  stayOf,
} from './beds24-flows.test-support'
import { handleBeds24Webhook } from './handle-beds24-webhook'
import type {
  Beds24WebhookResult,
  HandleWebhookDeps,
} from './handle-beds24-webhook'

beforeEach(resetTables)
afterAll(async () => {
  await resetTables()
  await db.$client.end()
})

function setUp(over: Partial<HandleWebhookDeps> = {}) {
  const bookingId = newBookingId()
  const source = fakeSource([snapshot({ bookingId })])
  const deps: HandleWebhookDeps = {
    ...applyDeps(),
    source,
    reader: source,
    ...over,
  }
  const send = (secret = WEBHOOK_SECRET) =>
    handleBeds24Webhook(source.webhookRequest(bookingId, secret), deps)
  return { bookingId, source, deps, send }
}

describe('handleBeds24Webhook', () => {
  test('a wrong secret is unauthorized and records nothing', async () => {
    const { bookingId, send } = setUp()
    expect(await send('wrong')).toEqual({ kind: 'unauthorized' })
    expect(await eventsOf(bookingId)).toEqual([])
  })

  test('a booking is applied and accepted', async () => {
    const { bookingId, send } = setUp()
    expect(await send()).toEqual({ kind: 'accepted' })
    expect(await stayOf(bookingId)).toMatchObject({ status: 'confirmed' })
    expect(await linksOf(await stayIdOf(bookingId))).toHaveLength(1)
  })

  test('an exact re-delivery is accepted and writes nothing', async () => {
    const { bookingId, send } = setUp()
    await send()
    expect(await send()).toEqual({ kind: 'accepted' })
    expect(await eventsOf(bookingId)).toHaveLength(1)
  })

  test('an ignored booking (owner block) is accepted', async () => {
    const bookingId = newBookingId()
    const source = fakeSource([snapshot({ bookingId, status: 'black' })])
    const result = await handleBeds24Webhook(
      source.webhookRequest(bookingId, WEBHOOK_SECRET),
      { ...applyDeps(), source, reader: source },
    )
    expect(result).toEqual({ kind: 'accepted' })
    expect(await eventsOf(bookingId)).toEqual([
      { outcome: 'ignored', source: 'webhook' },
    ])
  })

  test('an unreadable body is an invalid body', async () => {
    const { source, deps } = setUp()
    source.failNextWebhook({ kind: 'invalid_body', detail: 'bad' })
    const result = await handleBeds24Webhook(
      source.webhookRequest(1, WEBHOOK_SECRET),
      deps,
    )
    expect(result).toEqual({ kind: 'invalid_body' })
  })

  test('a failed apply asks for a retry, records nothing, and the retry applies it', async () => {
    const broken = setUp({ now: () => at('2027-01-03T10:00:00Z') })
    const failing: HandleWebhookDeps = {
      ...broken.deps,
      settings: { ...applyDeps().settings, graceDays: -1 },
    }
    let result: Beds24WebhookResult | undefined
    const logs = await captureLogs(async () => {
      result = await handleBeds24Webhook(
        broken.source.webhookRequest(broken.bookingId, WEBHOOK_SECRET),
        failing,
      )
    })
    expect(result).toEqual({ kind: 'retry_later' })
    expect(logs).toContain('beds24_webhook_failed')
    expect(await eventsOf(broken.bookingId)).toEqual([])
    expect(await stayOf(broken.bookingId)).toBeNull()

    expect(await broken.send()).toEqual({ kind: 'accepted' })
    expect(await eventsOf(broken.bookingId)).toHaveLength(1)
  })
})

describe('the webhook is a signal: the booking is read back from Beds24', () => {
  /** A source whose webhook parser hands out `posted` (an authenticated but untrue body) for every request. */
  function postedBody(bookingId: number, posted: BookingSnapshot) {
    const source = fakeSource([snapshot({ bookingId })])
    const forging = {
      ...source,
      parseWebhook: () => Promise.resolve(ok(posted)),
    }
    const deps: HandleWebhookDeps = {
      ...applyDeps(),
      source: forging,
      reader: source,
    }
    const send = () =>
      handleBeds24Webhook(
        source.webhookRequest(bookingId, WEBHOOK_SECRET),
        deps,
      )
    return { source, deps, send }
  }

  test('a body that differs from Beds24 is not applied: the booking Beds24 returns is', async () => {
    const bookingId = newBookingId()
    const { send } = postedBody(
      bookingId,
      snapshot({
        bookingId,
        status: 'cancelled',
        modifiedAt: at('2027-01-03T09:59:00Z'),
      }),
    )

    expect(await send()).toEqual({ kind: 'accepted' })

    expect(await stayOf(bookingId)).toMatchObject({ status: 'confirmed' })
    expect(await eventsOf(bookingId)).toEqual([
      { outcome: 'applied', source: 'webhook' },
    ])
  })

  test("Beds24's newer state is applied even when the body is older", async () => {
    const bookingId = newBookingId()
    const { source, send } = postedBody(bookingId, snapshot({ bookingId }))
    source.seed(
      snapshot({
        bookingId,
        departure: '2027-01-14',
        modifiedAt: at('2027-01-02T12:00:00Z'),
      }),
    )

    expect(await send()).toEqual({ kind: 'accepted' })

    expect(await stayOf(bookingId)).toMatchObject({
      departureOn: '2027-01-14',
    })
  })

  test('a failed read back applies and records nothing and asks Beds24 to retry; the retry applies it', async () => {
    const bookingId = newBookingId()
    const { source, send } = postedBody(
      bookingId,
      snapshot({ bookingId, status: 'cancelled' }),
    )
    source.failNext('getBooking', { kind: 'network', detail: 'timeout' })

    let result: Beds24WebhookResult | undefined
    const logs = await captureLogs(async () => {
      result = await send()
    })

    expect(result).toEqual({ kind: 'retry_later' })
    expect(logs).toContain('beds24_webhook_reread_failed')
    expect(await eventsOf(bookingId)).toEqual([])
    expect(await stayOf(bookingId)).toBeNull()

    expect(await send()).toEqual({ kind: 'accepted' })
    expect(await stayOf(bookingId)).toMatchObject({ status: 'confirmed' })
  })

  test('a booking that does not map is accepted with nothing applied, not retried: only a change in Beds24 can fix it', async () => {
    const bookingId = newBookingId()
    const { source, send } = postedBody(bookingId, snapshot({ bookingId }))
    source.seedInvalid({ bookingId, fields: ['departure (custom)'] })

    let result: Beds24WebhookResult | undefined
    const logs = await captureLogs(async () => {
      result = await send()
    })

    expect(result).toEqual({ kind: 'accepted' })
    expect(await eventsOf(bookingId)).toEqual([])
    expect(await stayOf(bookingId)).toBeNull()
    const lines = logs.split('\n').filter((line) => line !== '')
    expect(lines).toHaveLength(1)
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({
      event: 'beds24_webhook_not_applied',
      bookingId,
      reason: 'unmappable',
    })
  })

  test('a booking Beds24 no longer has is accepted with nothing applied', async () => {
    const bookingId = newBookingId()
    const source = fakeSource([])
    const deps: HandleWebhookDeps = {
      ...applyDeps(),
      source: {
        parseWebhook: () => Promise.resolve(ok(snapshot({ bookingId }))),
      },
      reader: source,
    }

    const result = await handleBeds24Webhook(
      source.webhookRequest(bookingId, WEBHOOK_SECRET),
      deps,
    )

    expect(result).toEqual({ kind: 'accepted' })
    expect(await eventsOf(bookingId)).toEqual([])
    expect(await stayOf(bookingId)).toBeNull()
  })

  test('without the Beds24 API nothing can be read back: accepted, nothing applied, and it says so in the log', async () => {
    const { bookingId, source } = setUp()

    let result: Beds24WebhookResult | undefined
    const logs = await captureLogs(async () => {
      result = await handleBeds24Webhook(
        source.webhookRequest(bookingId, WEBHOOK_SECRET),
        { ...applyDeps(), source, reader: null },
      )
    })

    expect(result).toEqual({ kind: 'accepted' })
    expect(logs).toContain('beds24_webhook_not_applied')
    expect(await eventsOf(bookingId)).toEqual([])
  })
})
