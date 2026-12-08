// The phase-1 Beds24 webhook against a real Postgres and the fake booking source: answers (decision 65) and what is
// stored behind each.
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
import type { HandleWebhookDeps } from './handle-beds24-webhook'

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
  test('a wrong secret answers 401 and records nothing', async () => {
    const { bookingId, send } = setUp()
    const response = await send('wrong')
    expect(response.status).toBe(401)
    expect(await response.text()).toBe('unauthorized')
    expect(await eventsOf(bookingId)).toEqual([])
  })

  test('a booking is applied and answered 200 without details', async () => {
    const { bookingId, send } = setUp()
    const response = await send()
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('ok')
    expect(await stayOf(bookingId)).toMatchObject({ status: 'confirmed' })
    expect(await linksOf(await stayIdOf(bookingId))).toHaveLength(1)
  })

  test('an exact re-delivery answers 200 and writes nothing', async () => {
    const { bookingId, send } = setUp()
    await send()
    const response = await send()
    expect(response.status).toBe(200)
    expect(await eventsOf(bookingId)).toHaveLength(1)
  })

  test('an ignored booking (owner block) answers 200', async () => {
    const bookingId = newBookingId()
    const source = fakeSource([snapshot({ bookingId, status: 'black' })])
    const response = await handleBeds24Webhook(
      source.webhookRequest(bookingId, WEBHOOK_SECRET),
      { ...applyDeps(), source },
    )
    expect(response.status).toBe(200)
    expect(await eventsOf(bookingId)).toEqual([
      { outcome: 'ignored', source: 'webhook' },
    ])
  })

  test('an unreadable body answers 400', async () => {
    const { source, deps } = setUp()
    source.failNextWebhook({ kind: 'invalid_body', detail: 'bad' })
    const response = await handleBeds24Webhook(
      source.webhookRequest(1, WEBHOOK_SECRET),
      deps,
    )
    expect(response.status).toBe(400)
  })

  test('a failed apply answers 500, records nothing, and the retry applies it', async () => {
    const broken = setUp({ ...applyDeps(at('2027-01-03T10:00:00Z')) })
    const failing: HandleWebhookDeps = {
      ...broken.deps,
      settings: { ...applyDeps().settings, graceDays: -1 },
    }
    let response: Response | undefined
    const logs = await captureLogs(async () => {
      response = await handleBeds24Webhook(
        broken.source.webhookRequest(broken.bookingId, WEBHOOK_SECRET),
        failing,
      )
    })
    expect(response?.status).toBe(500)
    expect(await response?.text()).toBe('error')
    expect(logs).toContain('beds24_webhook_failed')
    expect(await eventsOf(broken.bookingId)).toEqual([])
    expect(await stayOf(broken.bookingId)).toBeNull()

    const retry = await broken.send()
    expect(retry.status).toBe(200)
    expect(await eventsOf(broken.bookingId)).toHaveLength(1)
  })
})
