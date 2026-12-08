import { describe, expect, test, vi } from 'vitest'
import {
  secondTokenReply,
  tokenReply,
} from '../../../test/fixtures/beds24/auth'
import {
  bookingsPage,
  bookingsRefused,
  cancelledGroupA11,
  confirmedA10,
  malformed,
  ownerBlock,
  virtualRoomNoInfo,
} from '../../../test/fixtures/beds24/bookings'
import {
  createdReply,
  createdReplyWithoutId,
  refusedReply,
  updatedReply,
} from '../../../test/fixtures/beds24/info-items'
import { confirmedWebhook } from '../../../test/fixtures/beds24/webhook'
import {
  MAX_PAGES,
  SHORT_CALL_BUDGET,
  createBeds24BookingSource,
} from './booking-source'
import {
  CREATE_OUTCOME_UNKNOWN_DETAIL,
  WRITES_DISABLED_DETAIL,
} from './write-guest-link'
import type { Beds24Credits } from './booking-source'
import { createMemoryTokenStore } from './token-store'
import { WEBHOOK_SECRET_HEADER } from './webhook'

const SECRET = 's'.repeat(64)
const URL_TEXT =
  'https://apt.example.test/s/BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB'
const QUERY = {
  modifiedSince: new Date('2026-12-07T09:45:00.123Z'),
  departureFrom: '2026-12-06',
}

type Reply = Response | Error
type RouteName = 'token' | 'get' | 'post'

const json = (
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })

function routeOf(url: URL, init: RequestInit | undefined): RouteName {
  if (url.pathname.endsWith('/authentication/token')) return 'token'
  return (init?.method ?? 'GET') === 'POST' ? 'post' : 'get'
}

function setup(
  routes: Partial<Record<RouteName, ReadonlyArray<Reply>>>,
  extra: {
    propertyId?: number
    onCredits?: (c: Beds24Credits) => void | Promise<void>
    http?: { retries?: number; timeoutMs?: number }
    sleep?: (ms: number) => Promise<void>
    writesEnabled?: boolean
  } = {},
) {
  const queues: Record<RouteName, Array<Reply>> = {
    token: [...(routes.token ?? [json(200, tokenReply)])],
    get: [...(routes.get ?? [])],
    post: [...(routes.post ?? [])],
  }
  const fetchImpl = vi.fn<typeof fetch>((input, init) => {
    const url = new URL(String(input))
    const next = queues[routeOf(url, init)].shift()
    if (next === undefined) return Promise.reject(new Error('unexpected call'))
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next)
  })
  const source = createBeds24BookingSource({
    refreshToken: 'R'.repeat(160),
    tokenStore: createMemoryTokenStore(),
    webhookSecret: SECRET,
    fetchImpl,
    sleep: () => Promise.resolve(),
    now: () => new Date('2026-12-08T10:00:00Z'),
    writesEnabled: true,
    ...extra,
  })
  const calls = (name: RouteName) =>
    fetchImpl.mock.calls
      .map(([input, init]) => ({ url: new URL(String(input)), init }))
      .filter(({ url, init }) => routeOf(url, init) === name)
  return { source, fetchImpl, calls }
}

const tokenOf = (init: RequestInit | undefined) =>
  new Headers(init?.headers).get('token')

describe('listChanged', () => {
  test('asks GET /bookings for every status, changed since, with info items, using the token header', async () => {
    const { source, calls } = setup(
      { get: [json(200, bookingsPage([]))] },
      { propertyId: 369898 },
    )
    expect(await source.listChanged(QUERY)).toEqual({
      ok: true,
      value: { snapshots: [], invalid: [] },
    })
    const call = calls('get').at(0)
    expect(call?.url.origin + (call?.url.pathname ?? '')).toBe(
      'https://beds24.com/api/v2/bookings',
    )
    const params = call?.url.searchParams
    expect(params?.get('modifiedFrom')).toBe('2026-12-07T09:45:00')
    expect(params?.get('departureFrom')).toBe('2026-12-06')
    expect(params?.getAll('status')).toEqual([
      'confirmed',
      'new',
      'request',
      'inquiry',
      'cancelled',
    ])
    expect(params?.get('includeInfoItems')).toBe('true')
    expect(params?.get('propertyId')).toBe('369898')
    expect(tokenOf(call?.init)).toBe(tokenReply.token)
    expect(call?.url.toString()).not.toContain(tokenReply.token)
  })

  test('without a property id the property filter is left out', async () => {
    const { source, calls } = setup({ get: [json(200, bookingsPage([]))] })
    await source.listChanged(QUERY)
    expect(calls('get').at(0)?.url.searchParams.has('propertyId')).toBe(false)
  })

  test('maps every booking in the reply to a snapshot', async () => {
    const page = bookingsPage([confirmedA10, virtualRoomNoInfo, ownerBlock])
    const { source } = setup({ get: [json(200, page)] })
    const result = await source.listChanged(QUERY)
    expect(result.ok && result.value.snapshots.map((s) => s.bookingId)).toEqual(
      [81000001, 81000002, 81000006],
    )
    expect(result.ok && result.value.snapshots[0]?.guestLinkItem?.id).toBe(5502)
    expect(result.ok && result.value.snapshots[1]?.guestLinkItem).toBeNull()
  })

  test('follows the pages until there is no next one', async () => {
    const { source, calls } = setup({
      get: [
        json(200, bookingsPage([confirmedA10], true)),
        json(200, bookingsPage([cancelledGroupA11], true)),
        json(200, bookingsPage([virtualRoomNoInfo])),
      ],
    })
    const result = await source.listChanged(QUERY)
    expect(result.ok && result.value.snapshots.length).toBe(3)
    expect(calls('get').map((c) => c.url.searchParams.get('page'))).toEqual([
      null,
      '2',
      '3',
    ])
    expect(calls('get').at(1)?.url.host).toBe('beds24.com')
  })

  test('stops with an error after too many pages', async () => {
    const pages = Array.from({ length: MAX_PAGES + 1 }, () =>
      json(200, bookingsPage([], true)),
    )
    const { source, calls } = setup({ get: pages })
    expect(await source.listChanged(QUERY)).toMatchObject({
      ok: false,
      error: { kind: 'invalid_response' },
    })
    expect(calls('get')).toHaveLength(MAX_PAGES)
  })

  test('one malformed booking comes back as invalid next to the valid ones, logged by id without personal values (L4-01)', async () => {
    const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true)
    const page = bookingsPage([confirmedA10, malformed])
    const { source } = setup({ get: [json(200, page)] })
    const result = await source.listChanged(QUERY)
    expect(result.ok && result.value.snapshots.map((s) => s.bookingId)).toEqual(
      [81000001],
    )
    expect(result.ok && result.value.invalid).toMatchObject([
      { bookingId: 81000007 },
    ])
    const logged = stdout.mock.calls.map((c) => String(c[0])).join('')
    stdout.mockRestore()
    expect(logged).toContain('beds24_booking_invalid')
    expect(logged).toContain('81000007')
    // The valid snapshot carries its guest's name by design; the log and the invalid entries must not.
    const invalid = result.ok ? JSON.stringify(result.value.invalid) : ''
    expect(logged + invalid).not.toMatch(/Secret|Ivana|Petrova|pending-review/)
  })

  test('invalid bookings on every page are collected', async () => {
    const { source } = setup({
      get: [
        json(200, bookingsPage([confirmedA10, malformed], true)),
        json(200, bookingsPage([malformed])),
      ],
    })
    const result = await source.listChanged(QUERY)
    expect(result.ok && result.value.snapshots).toHaveLength(1)
    expect(result.ok && result.value.invalid).toHaveLength(2)
  })

  test('success false is rejected, without vendor text', async () => {
    const { source } = setup({ get: [json(200, bookingsRefused)] })
    const result = await source.listChanged(QUERY)
    expect(result).toMatchObject({ ok: false, error: { kind: 'rejected' } })
    expect(JSON.stringify(result)).not.toContain('Invalid parameter')
  })

  test.each([
    ['no data list', { success: true }],
    ['data not a list', { success: true, data: {} }],
    ['an empty body', null],
  ])('%s is an invalid response', async (_l, body) => {
    const { source } = setup({ get: [json(200, body)] })
    expect(await source.listChanged(QUERY)).toMatchObject({
      ok: false,
      error: { kind: 'invalid_response' },
    })
  })

  test('a 401 refreshes the token once and retries once', async () => {
    const { source, calls } = setup({
      token: [json(200, tokenReply), json(200, secondTokenReply)],
      get: [json(401, {}), json(200, bookingsPage([confirmedA10]))],
    })
    const result = await source.listChanged(QUERY)
    expect(result.ok && result.value.snapshots.length).toBe(1)
    expect(calls('get').map((c) => tokenOf(c.init))).toEqual([
      tokenReply.token,
      secondTokenReply.token,
    ])
    expect(calls('token')).toHaveLength(2)
  })

  test('a second 401 after the refresh is unauthorized', async () => {
    const { source, calls } = setup({
      token: [json(200, tokenReply), json(200, secondTokenReply)],
      get: [json(401, {}), json(401, {})],
    })
    expect(await source.listChanged(QUERY)).toMatchObject({
      ok: false,
      error: { kind: 'unauthorized' },
    })
    expect(calls('get')).toHaveLength(2)
  })

  test('a 401 whose token refresh then fails is unauthorized, without a second data call', async () => {
    const { source, calls } = setup({
      token: [json(200, tokenReply), json(401, {})],
      get: [json(401, {})],
    })
    expect(await source.listChanged(QUERY)).toMatchObject({
      ok: false,
      error: { kind: 'unauthorized' },
    })
    expect(calls('get')).toHaveLength(1)
  })

  test('the new token is kept for the next call', async () => {
    const { source, calls } = setup({
      token: [json(200, tokenReply), json(200, secondTokenReply)],
      get: [
        json(401, {}),
        json(200, bookingsPage([])),
        json(200, bookingsPage([])),
      ],
    })
    await source.listChanged(QUERY)
    await source.listChanged(QUERY)
    expect(calls('token')).toHaveLength(2)
    expect(tokenOf(calls('get').at(2)?.init)).toBe(secondTokenReply.token)
  })

  test.each([
    [403, 'unauthorized'],
    [400, 'rejected'],
    [404, 'rejected'],
  ] as const)('HTTP %i is %s', async (status, kind) => {
    const { source } = setup({ get: [json(status, { error: 'vendor' })] })
    const result = await source.listChanged(QUERY)
    expect(result).toMatchObject({ ok: false, error: { kind } })
    expect(JSON.stringify(result)).not.toContain('vendor')
  })

  test('429 after the GET retries is rate_limited', async () => {
    const { source, calls } = setup({
      get: [json(429, {}), json(429, {}), json(429, {})],
    })
    expect(await source.listChanged(QUERY)).toMatchObject({
      ok: false,
      error: { kind: 'rate_limited' },
    })
    expect(calls('get')).toHaveLength(3)
  })

  test('a 5xx that recovers on a retry succeeds; one that does not is unknown', async () => {
    const recovering = setup({
      get: [json(502, {}), json(200, bookingsPage([]))],
    })
    expect(await recovering.source.listChanged(QUERY)).toEqual({
      ok: true,
      value: { snapshots: [], invalid: [] },
    })
    const failing = setup({
      get: [json(500, {}), json(500, {}), json(500, {})],
    })
    expect(await failing.source.listChanged(QUERY)).toMatchObject({
      ok: false,
      error: { kind: 'unknown' },
    })
  })

  test('a network failure is network', async () => {
    const down = new TypeError('fetch failed')
    const { source } = setup({ get: [down, down, down] })
    expect(await source.listChanged(QUERY)).toMatchObject({
      ok: false,
      error: { kind: 'network' },
    })
  })

  test('a failed token refresh stops the call before /bookings', async () => {
    const { source, calls } = setup({ token: [json(401, {})] })
    expect(await source.listChanged(QUERY)).toMatchObject({
      ok: false,
      error: { kind: 'unauthorized' },
    })
    expect(calls('get')).toHaveLength(0)
  })

  test.each([
    ['an invalid date', { ...QUERY, modifiedSince: new Date('x') }],
    ['a bad departure day', { ...QUERY, departureFrom: '2026-13-01' }],
  ])('%s is refused without calling Beds24', async (_l, query) => {
    const { source, fetchImpl } = setup({})
    expect(await source.listChanged(query)).toMatchObject({
      ok: false,
      error: { kind: 'unknown' },
    })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  test.each([
    [
      'the SPEC names',
      {
        'X-FiveMinCreditLimit-Remaining': '87',
        'X-FiveMinCreditLimit-ResetsIn': '120',
        'X-RequestCost': '2',
      },
    ],
    [
      'the wiki names',
      {
        'x-five-min-limit-remaining': '87',
        'x-five-min-limit-resets-in': '120',
        'x-request-cost': '2',
      },
    ],
  ])('reports the credit headers (%s)', async (_l, headers) => {
    const onCredits = vi.fn()
    const { source } = setup(
      { get: [json(200, bookingsPage([]), headers)] },
      { onCredits },
    )
    await source.listChanged(QUERY)
    expect(onCredits).toHaveBeenCalledWith({
      remaining: 87,
      resetsInSeconds: 120,
      requestCost: 2,
    })
  })

  test('credit headers that are not numbers are ignored', async () => {
    const onCredits = vi.fn()
    const headers = {
      'x-request-cost': 'lots',
      'X-FiveMinCreditLimit-Remaining': '-3',
    }
    const { source } = setup(
      { get: [json(200, bookingsPage([]), headers)] },
      { onCredits },
    )
    await source.listChanged(QUERY)
    expect(onCredits).not.toHaveBeenCalled()
  })

  test('no credit headers, no report', async () => {
    const onCredits = vi.fn()
    const { source } = setup(
      { get: [json(200, bookingsPage([]))] },
      { onCredits },
    )
    await source.listChanged(QUERY)
    expect(onCredits).not.toHaveBeenCalled()
  })

  test('an onCredits callback that throws never escapes the port, and a fixed event is logged', async () => {
    const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true)
    const { source } = setup(
      { get: [json(200, bookingsPage([]), { 'x-request-cost': '2' })] },
      {
        onCredits: () => {
          throw new Error('db down')
        },
      },
    )
    const result = await source.listChanged(QUERY)
    const logged = stderr.mock.calls.map((c) => String(c[0])).join('')
    stderr.mockRestore()
    expect(result.ok).toBe(true)
    expect(logged).toContain('beds24_credits_report_failed')
  })

  test('an onCredits callback that rejects is caught too (no unhandled rejection)', async () => {
    const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true)
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    const { source } = setup(
      { get: [json(200, bookingsPage([]), { 'x-request-cost': '2' })] },
      { onCredits: () => Promise.reject(new Error('db down')) },
    )
    const result = await source.listChanged(QUERY)
    await new Promise((resolve) => setTimeout(resolve, 10))
    process.off('unhandledRejection', unhandled)
    const logged = stderr.mock.calls.map((c) => String(c[0])).join('')
    stderr.mockRestore()
    expect(result.ok).toBe(true)
    expect(unhandled).not.toHaveBeenCalled()
    expect(logged).toContain('beds24_credits_report_failed')
  })

  test('never logs the token', async () => {
    const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true)
    const { source } = setup({ get: [json(200, bookingsPage([]))] })
    await source.listChanged(QUERY)
    const logged = stdout.mock.calls.map((c) => String(c[0])).join('')
    stdout.mockRestore()
    expect(logged).not.toContain(tokenReply.token)
  })
})

describe('getBooking', () => {
  test('asks for the id in every status with info items and returns the snapshot', async () => {
    const { source, calls } = setup({
      get: [json(200, bookingsPage([confirmedA10]))],
    })
    const result = await source.getBooking(81000001)
    expect(result.ok && result.value?.guestLinkItem?.id).toBe(5502)
    const params = calls('get').at(0)?.url.searchParams
    expect(params?.get('id')).toBe('81000001')
    expect(params?.getAll('status')).toEqual([
      'confirmed',
      'new',
      'request',
      'inquiry',
      'black',
      'cancelled',
    ])
    expect(params?.get('includeInfoItems')).toBe('true')
  })

  test('an empty reply is null', async () => {
    const { source } = setup({ get: [json(200, bookingsPage([]))] })
    expect(await source.getBooking(81000001)).toEqual({ ok: true, value: null })
  })

  test('a reply with only other bookings is null', async () => {
    const { source } = setup({ get: [json(200, bookingsPage([ownerBlock]))] })
    expect(await source.getBooking(81000001)).toEqual({ ok: true, value: null })
  })

  test('a malformed matching booking is an invalid response', async () => {
    const { source } = setup({
      get: [json(200, bookingsPage([{ ...confirmedA10, roomId: 'A10' }]))],
    })
    expect(await source.getBooking(81000001)).toMatchObject({
      ok: false,
      error: { kind: 'invalid_response' },
    })
  })

  test.each([0, -1, 1.5, Number.NaN])(
    'a bad booking id (%s) is refused without calling Beds24',
    async (id) => {
      const { source, fetchImpl } = setup({})
      expect(await source.getBooking(id)).toMatchObject({
        ok: false,
        error: { kind: 'unknown' },
      })
      expect(fetchImpl).not.toHaveBeenCalled()
    },
  )
})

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
    'with SHORT_CALL_BUDGET a token fetch that fails with %s is tried once, with no wait (D2)',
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

  test('a slow token endpoint gives up within the call budget (D2)', async () => {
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
