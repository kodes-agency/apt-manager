// The Beds24 booking source against scripted replies: writing the guest link back, parsing a webhook and refusing
// writes outside production.
import { describe, expect, test, vi } from 'vitest'
import {
  secondTokenReply,
  tokenReply,
} from '../../../test/fixtures/beds24/auth'
import {
  bookingsPage,
  confirmedA10,
} from '../../../test/fixtures/beds24/bookings'
import {
  createdReply,
  createdReplyWithoutId,
  refusedReply,
  updatedReply,
} from '../../../test/fixtures/beds24/info-items'
import { confirmedWebhook } from '../../../test/fixtures/beds24/webhook'
import { SHORT_CALL_BUDGET, createBeds24BookingSource } from './booking-source'
import {
  CREATE_OUTCOME_UNKNOWN_DETAIL,
  WRITES_DISABLED_DETAIL,
} from './write-guest-link'
import { createMemoryTokenStore } from './token-store'
import { WEBHOOK_SECRET_HEADER } from './webhook'
import {
  SECRET,
  URL_TEXT,
  json,
  routeOf,
  setup,
  tokenOf,
} from './booking-source.test-support'

describe('writeGuestLink', () => {
  const create = { bookingId: 81000001, infoItemId: null, url: URL_TEXT }
  const update = { bookingId: 81000001, infoItemId: 5502, url: URL_TEXT }
  const withItems = (infoItems: ReadonlyArray<unknown>) =>
    json(200, bookingsPage([{ ...confirmedA10, infoItems }]))
  const noLinkYet = () => withItems([])
  const linkItem = (id: number, text: string) => ({
    id,
    code: 'GUESTLINK',
    text,
  })

  test('creates the GUESTLINK item with POST /bookings and returns its new id', async () => {
    const { source, calls } = setup({
      get: [noLinkYet()],
      post: [json(200, createdReply(5600, URL_TEXT))],
    })
    expect(await source.writeGuestLink(create)).toEqual({
      ok: true,
      value: { infoItemId: 5600 },
    })
    const call = calls('post').at(0)
    expect(call?.url.pathname).toBe('/api/v2/bookings')
    expect(JSON.parse(String(call?.init?.body))).toEqual([
      { id: 81000001, infoItems: [{ code: 'GUESTLINK', text: URL_TEXT }] },
    ])
    const headers = new Headers(call?.init?.headers)
    expect(headers.get('content-type')).toBe('application/json')
    expect(headers.get('token')).toBe(tokenReply.token)
  })

  test('a create reads the booking first and adopts an existing GUESTLINK item with the same text, sending nothing', async () => {
    const { source, calls } = setup({
      get: [withItems([linkItem(5700, URL_TEXT)])],
    })
    expect(await source.writeGuestLink(create)).toEqual({
      ok: true,
      value: { infoItemId: 5700 },
    })
    expect(calls('post')).toHaveLength(0)
  })

  test('a create finds an existing GUESTLINK item by its code whatever its text, and updates it by id', async () => {
    const { source, calls } = setup({
      get: [withItems([linkItem(5700, 'something Beds24 rewrote')])],
      post: [json(200, updatedReply(5700, URL_TEXT))],
    })
    expect(await source.writeGuestLink(create)).toEqual({
      ok: true,
      value: { infoItemId: 5700 },
    })
    expect(JSON.parse(String(calls('post').at(0)?.init?.body))).toEqual([
      {
        id: 81000001,
        infoItems: [{ id: 5700, code: 'GUESTLINK', text: URL_TEXT }],
      },
    ])
  })

  test('a create whose pre-read fails sends no POST', async () => {
    const { source, calls } = setup({ get: [json(503, {}), json(503, {})] })
    const result = await source.writeGuestLink(create)
    expect(result.ok).toBe(false)
    expect(calls('post')).toHaveLength(0)
  })

  test('a create for a booking Beds24 does not have sends no POST and is rejected', async () => {
    const { source, calls } = setup({ get: [json(200, bookingsPage([]))] })
    expect(await source.writeGuestLink(create)).toMatchObject({
      ok: false,
      error: { kind: 'rejected' },
    })
    expect(calls('post')).toHaveLength(0)
  })

  test('with a short call budget (calls made under the stay lock) a failing read is tried once', async () => {
    const { source: short, calls } = setup(
      { get: [json(503, {}), noLinkYet()] },
      { http: { retries: 0, timeoutMs: 5_000 } },
    )
    const result = await short.writeGuestLink(create)
    expect(result).toMatchObject({ ok: false, error: { kind: 'unknown' } })
    expect(calls('get')).toHaveLength(1)
    expect(calls('post')).toHaveLength(0)
  })

  test.each([
    ['503', () => json(503, {})],
    ['429 with Retry-After 60', () => json(429, {}, { 'retry-after': '60' })],
  ])(
    'with SHORT_CALL_BUDGET a token fetch that fails with %s is tried once, with no wait',
    async (_name, reply) => {
      const sleep = vi.fn(() => Promise.resolve())
      const { source, calls } = setup(
        { token: [reply(), reply(), reply()] },
        { http: SHORT_CALL_BUDGET, sleep },
      )
      const result = await source.writeGuestLink(create)
      expect(result.ok).toBe(false)
      expect(calls('token')).toHaveLength(1)
      expect(sleep).not.toHaveBeenCalled()
      expect(calls('get')).toHaveLength(0)
    },
  )

  test('a slow token endpoint gives up within the call budget', async () => {
    const fetchImpl = vi.fn<typeof fetch>(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(init.signal?.reason ?? new Error('aborted'))
          })
        }),
    )
    const source = createBeds24BookingSource({
      refreshToken: 'R'.repeat(160),
      tokenStore: createMemoryTokenStore(),
      webhookSecret: SECRET,
      writesEnabled: true,
      fetchImpl,
      sleep: () => Promise.resolve(),
      http: { retries: 0, timeoutMs: 50 },
    })
    const started = Date.now()
    const result = await source.getBooking(81000001)
    expect(result).toMatchObject({ ok: false, error: { kind: 'network' } })
    expect(Date.now() - started).toBeLessThan(2_000)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  test('updates the existing item by id', async () => {
    const { source, calls } = setup({
      post: [json(200, updatedReply(5502, URL_TEXT))],
    })
    expect(await source.writeGuestLink(update)).toEqual({
      ok: true,
      value: { infoItemId: 5502 },
    })
    expect(calls('get')).toHaveLength(0)
    expect(JSON.parse(String(calls('post').at(0)?.init?.body))).toEqual([
      {
        id: 81000001,
        infoItems: [{ id: 5502, code: 'GUESTLINK', text: URL_TEXT }],
      },
    ])
  })

  test('when the reply does not carry the new id, reads the booking back for it', async () => {
    const { source, calls } = setup({
      get: [noLinkYet(), withItems([linkItem(5600, URL_TEXT)])],
      post: [json(200, createdReplyWithoutId)],
    })
    expect(await source.writeGuestLink(create)).toEqual({
      ok: true,
      value: { infoItemId: 5600 },
    })
    expect(calls('get').at(1)?.url.searchParams.get('id')).toBe('81000001')
  })

  test('a read-back without our link is an invalid response', async () => {
    const { source } = setup({
      get: [noLinkYet(), noLinkYet()],
      post: [json(200, createdReplyWithoutId)],
    })
    expect(await source.writeGuestLink(create)).toMatchObject({
      ok: false,
      error: { kind: 'invalid_response' },
    })
  })

  test('success false is rejected, without vendor text', async () => {
    const { source } = setup({ post: [json(200, refusedReply)] })
    const result = await source.writeGuestLink(update)
    expect(result).toMatchObject({ ok: false, error: { kind: 'rejected' } })
    expect(JSON.stringify(result)).not.toContain('not found')
  })

  test.each([
    ['not an array', { success: true }],
    ['an empty array', []],
    ['an item without success', [{ new: {} }]],
  ])('a reply that is %s is an invalid response', async (_l, body) => {
    const { source } = setup({ post: [json(200, body)] })
    expect(await source.writeGuestLink(update)).toMatchObject({
      ok: false,
      error: { kind: 'invalid_response' },
    })
  })

  test('the POST is never retried on a 5xx; an update then fails as unknown', async () => {
    const { source, calls } = setup({ post: [json(503, {}), json(200, [])] })
    expect(await source.writeGuestLink(update)).toMatchObject({
      ok: false,
      error: { kind: 'unknown' },
    })
    expect(calls('post')).toHaveLength(1)
    expect(calls('get')).toHaveLength(0)
  })

  test('a create whose outcome is unknown (timeout) is checked by reading the booking back', async () => {
    const { source, calls } = setup({
      get: [noLinkYet(), withItems([linkItem(5600, URL_TEXT)])],
      post: [new TypeError('fetch failed')],
    })
    expect(await source.writeGuestLink(create)).toEqual({
      ok: true,
      value: { infoItemId: 5600 },
    })
    expect(calls('post')).toHaveLength(1)
  })

  test('an unknown-outcome create adopts a read-back item whose text differs and updates it by id', async () => {
    const { source, calls } = setup({
      get: [noLinkYet(), withItems([linkItem(5600, 'escaped by Beds24')])],
      post: [new TypeError('fetch failed'), json(200, updatedReply(5600, ''))],
    })
    expect(await source.writeGuestLink(create)).toEqual({
      ok: true,
      value: { infoItemId: 5600 },
    })
    expect(calls('post')).toHaveLength(2)
  })

  test('an unknown-outcome create that did not land keeps the original error', async () => {
    const { source } = setup({
      get: [noLinkYet(), noLinkYet()],
      post: [json(500, {})],
    })
    expect(await source.writeGuestLink(create)).toMatchObject({
      ok: false,
      error: { kind: 'unknown' },
    })
  })

  test('a create that landed with its reply lost and a failing read-back is an unknown outcome; the next create adds no second item', async () => {
    // Beds24 as a small state machine: the first POST lands, its reply is lost, and reads then fail.
    let items: ReadonlyArray<unknown> = []
    let isLost = true
    let areReadsDown = false
    const fetchImpl = vi.fn<typeof fetch>((input, init) => {
      const url = new URL(String(input))
      const route = routeOf(url, init)
      if (route === 'token') return Promise.resolve(json(200, tokenReply))
      if (route === 'get') {
        return areReadsDown
          ? Promise.reject(new TypeError('fetch failed'))
          : Promise.resolve(withItems(items))
      }
      items = [...items, linkItem(9001 + items.length, URL_TEXT)]
      if (!isLost)
        return Promise.resolve(json(200, createdReply(9002, URL_TEXT)))
      areReadsDown = true
      return Promise.reject(new TypeError('fetch failed'))
    })
    const source = createBeds24BookingSource({
      refreshToken: 'R'.repeat(160),
      tokenStore: createMemoryTokenStore(),
      webhookSecret: SECRET,
      writesEnabled: true,
      fetchImpl,
      sleep: () => Promise.resolve(),
      now: () => new Date('2026-12-08T10:00:00Z'),
    })

    expect(await source.writeGuestLink(create)).toMatchObject({
      ok: false,
      error: { kind: 'unknown', detail: CREATE_OUTCOME_UNKNOWN_DETAIL },
    })
    expect(items).toHaveLength(1)

    isLost = false
    areReadsDown = false
    expect(await source.writeGuestLink(create)).toEqual({
      ok: true,
      value: { infoItemId: 9001 },
    })
    expect(items).toHaveLength(1)
  })

  test('a 401 on the POST refreshes the token and sends once more', async () => {
    const { source, calls } = setup({
      token: [json(200, tokenReply), json(200, secondTokenReply)],
      post: [json(401, {}), json(200, updatedReply(5502, URL_TEXT))],
    })
    expect(await source.writeGuestLink(update)).toEqual({
      ok: true,
      value: { infoItemId: 5502 },
    })
    expect(calls('post').map((c) => tokenOf(c.init))).toEqual([
      tokenReply.token,
      secondTokenReply.token,
    ])
  })

  test('429 on the POST is rate_limited, not retried', async () => {
    const { source, calls } = setup({ post: [json(429, {})] })
    expect(await source.writeGuestLink(update)).toMatchObject({
      ok: false,
      error: { kind: 'rate_limited' },
    })
    expect(calls('post')).toHaveLength(1)
  })

  test.each([
    ['a non-https url', { ...create, url: 'http://apt.example.test/s/x' }],
    ['not a url', { ...create, url: 'link' }],
    ['a bad booking id', { ...create, bookingId: 0 }],
    ['a bad info item id', { ...create, infoItemId: -3 }],
  ])('%s is refused without calling Beds24', async (_l, input) => {
    const { source, fetchImpl } = setup({})
    expect(await source.writeGuestLink(input)).toMatchObject({
      ok: false,
      error: { kind: 'unknown' },
    })
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})

describe('parseWebhook', () => {
  test('checks the configured secret and maps the body', async () => {
    const { source, fetchImpl } = setup({})
    const request = (secret: string) =>
      new Request('https://apt.example.test/webhooks/beds24', {
        method: 'POST',
        headers: { [WEBHOOK_SECRET_HEADER]: secret },
        body: JSON.stringify(confirmedWebhook),
      })
    expect(await source.parseWebhook(request(SECRET))).toMatchObject({
      ok: true,
      value: { bookingId: 81000001 },
    })
    expect(await source.parseWebhook(request('wrong'))).toMatchObject({
      ok: false,
      error: { kind: 'unauthorized' },
    })
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})

describe('createBeds24BookingSource: writes off outside production', () => {
  test('writeGuestLink makes no HTTP call at all and answers with the fixed disabled outcome', async () => {
    const { source, fetchImpl } = setup({}, { writesEnabled: false })

    const create = await source.writeGuestLink({
      bookingId: 81000001,
      infoItemId: null,
      url: URL_TEXT,
    })
    const update = await source.writeGuestLink({
      bookingId: 81000001,
      infoItemId: 55,
      url: URL_TEXT,
    })

    for (const result of [create, update]) {
      expect(result).toMatchObject({
        ok: false,
        error: { kind: 'rejected', detail: WRITES_DISABLED_DETAIL },
      })
    }
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})
