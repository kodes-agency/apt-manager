// The phase-1 Beds24 webhook against a real Postgres and the fake booking source: results (decision 65; the route
// maps them to HTTP) and what is stored behind each.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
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
  const deps: HandleWebhookDeps = { ...applyDeps(), source, ...over }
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
      { ...applyDeps(), source },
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
    const broken = setUp({ ...applyDeps(at('2027-01-03T10:00:00Z')) })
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
