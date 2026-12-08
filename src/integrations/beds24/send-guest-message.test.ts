import { afterEach, describe, expect, test, vi } from 'vitest'
import { tokenReply } from '../../../test/fixtures/beds24/auth'
import { createBeds24GuestMessenger } from './send-guest-message'
import { WRITES_DISABLED_DETAIL } from './write-guest-link'
import { createMemoryTokenStore } from './token-store'

const PIN = '482915'
const MESSAGE = { bookingId: 81234567, text: `Your door code: ${PIN}` }

type Reply = Response | Error

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })

function setup(
  posts: readonly Reply[],
  tokens: readonly Reply[] = [],
  extra: { readonly writesEnabled?: boolean } = {},
) {
  const tokenQueue = [...tokens, json(200, tokenReply), json(200, tokenReply)]
  const postQueue = [...posts]
  const fetchImpl = vi.fn<typeof fetch>((input) => {
    const url = new URL(String(input))
    const queue = url.pathname.endsWith('/authentication/token')
      ? tokenQueue
      : postQueue
    const next = queue.shift()
    if (next === undefined) return Promise.reject(new Error('unexpected call'))
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next)
  })
  const messenger = createBeds24GuestMessenger({
    refreshToken: 'R'.repeat(160),
    tokenStore: createMemoryTokenStore(),
    fetchImpl,
    sleep: () => Promise.resolve(),
    now: () => new Date('2026-12-08T10:00:00Z'),
    writesEnabled: true,
    ...extra,
  })
  const posted = () =>
    fetchImpl.mock.calls
      .map(([input, init]) => ({ url: new URL(String(input)), init }))
      .filter(({ url }) => url.pathname.endsWith('/bookings/messages'))
  return { messenger, fetchImpl, posted }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('createBeds24GuestMessenger', () => {
  test('posts the message to /bookings/messages with the token header', async () => {
    const { messenger, posted } = setup([json(200, [{ success: true }])])

    const result = await messenger.sendGuestMessage(MESSAGE)

    expect(result).toEqual({ ok: true, value: undefined })
    const call = posted().at(0)
    expect(call?.init?.method).toBe('POST')
    expect(new Headers(call?.init?.headers).get('token')).toBeTruthy()
    expect(JSON.parse(String(call?.init?.body))).toEqual([
      { bookingId: MESSAGE.bookingId, message: MESSAGE.text },
    ])
  })

  test('success false is rejected, without vendor text', async () => {
    const { messenger } = setup([
      json(200, [{ success: false, errors: [{ message: 'vendor words' }] }]),
    ])

    const result = await messenger.sendGuestMessage(MESSAGE)

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.kind).toBe('rejected')
    expect(JSON.stringify(result.error)).not.toContain('vendor words')
  })

  test('a reply that is not the expected array is an invalid response', async () => {
    const { messenger } = setup([json(200, { unexpected: true })])

    const result = await messenger.sendGuestMessage(MESSAGE)

    expect(result.ok ? null : result.error.kind).toBe('invalid_response')
  })

  test('a 5xx is unknown and the POST is not retried', async () => {
    const { messenger, posted } = setup([json(503, {}), json(200, [])])

    const result = await messenger.sendGuestMessage(MESSAGE)

    expect(result.ok ? null : result.error.kind).toBe('unknown')
    expect(posted()).toHaveLength(1)
  })

  test('a network failure is network', async () => {
    const { messenger } = setup([new TypeError('fetch failed')])

    const result = await messenger.sendGuestMessage(MESSAGE)

    expect(result.ok ? null : result.error.kind).toBe('network')
  })

  test('a 401 refreshes the token and sends once more', async () => {
    const { messenger, posted } = setup([
      json(401, {}),
      json(200, [{ success: true }]),
    ])

    const result = await messenger.sendGuestMessage(MESSAGE)

    expect(result.ok).toBe(true)
    expect(posted()).toHaveLength(2)
  })

  test('429 is rate_limited', async () => {
    const { messenger } = setup([json(429, {})])

    const result = await messenger.sendGuestMessage(MESSAGE)

    expect(result.ok ? null : result.error.kind).toBe('rate_limited')
  })

  test.each([
    ['a booking id that is not a positive whole number', { bookingId: 0 }],
    ['an empty text', { text: '' }],
    ['a text over the limit', { text: 'x'.repeat(5_001) }],
  ])('%s is refused before anything is sent', async (_name, over) => {
    const { messenger, fetchImpl } = setup([])

    const result = await messenger.sendGuestMessage({ ...MESSAGE, ...over })

    expect(result.ok ? null : result.error.kind).toBe('rejected')
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  test('never logs the message text or the PIN', async () => {
    const out = vi.spyOn(process.stdout, 'write').mockReturnValue(true)
    const errOut = vi.spyOn(process.stderr, 'write').mockReturnValue(true)
    const { messenger } = setup([json(503, {})])

    await messenger.sendGuestMessage(MESSAGE)
    await setup([json(200, [{ success: true }])]).messenger.sendGuestMessage(
      MESSAGE,
    )

    const logged = [...out.mock.calls, ...errOut.mock.calls]
      .map(([line]) => String(line))
      .join('')
    expect(logged).not.toContain(PIN)
    expect(logged).not.toContain('door code')
  })
})

describe('createBeds24GuestMessenger: writes off outside production', () => {
  test('sendGuestMessage makes no HTTP call at all and answers with the fixed disabled outcome', async () => {
    const { messenger, fetchImpl } = setup([], [], { writesEnabled: false })

    const result = await messenger.sendGuestMessage(MESSAGE)

    expect(result).toEqual({
      ok: false,
      error: { kind: 'rejected', detail: WRITES_DISABLED_DETAIL },
    })
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})
