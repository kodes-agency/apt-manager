// The Beds24 booking source against scripted replies: listing the changed bookings and reading one booking. The guest
// link writes, the webhook parsing and the production guard are in booking-source-writes.test.ts.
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
import { MAX_PAGES } from './booking-source'
import { QUERY, json, setup, tokenOf } from './booking-source.test-support'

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

  test('one malformed booking comes back as invalid next to the valid ones, logged by id without personal values', async () => {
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
