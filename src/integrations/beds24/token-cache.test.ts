import { describe, expect, test, vi } from 'vitest'
import {
  refreshRejectedReply,
  secondTokenReply,
  tokenReply,
} from '../../../test/fixtures/beds24/auth'
import {
  createTokenCache,
  REFRESH_MARGIN_MS,
  REFUSAL_MEMORY_MS,
} from './token-cache'
import { createMemoryTokenStore } from './token-store'
import type { AccessToken, TokenStore } from './token-store'

const REFRESH_TOKEN = 'R'.repeat(160)
const START = new Date('2026-12-08T10:00:00Z')
const DAY_MS = 86_400_000

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })

function setup(
  options: {
    replies?: ReadonlyArray<Response | Error>
    store?: TokenStore
    refreshToken?: string
  } = {},
) {
  const queue = [...(options.replies ?? [json(200, tokenReply)])]
  const fetchImpl = vi.fn<typeof fetch>(() => {
    const next = queue.shift()
    if (next === undefined) return Promise.reject(new Error('no reply'))
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next)
  })
  let now = START
  const store = options.store ?? createMemoryTokenStore()
  const cache = createTokenCache({
    refreshToken: options.refreshToken ?? REFRESH_TOKEN,
    store,
    fetchImpl,
    sleep: () => Promise.resolve(),
    now: () => now,
  })
  const advance = (ms: number) => {
    now = new Date(now.getTime() + ms)
  }
  return { cache, fetchImpl, store, advance }
}

const requestHeaders = (
  fetchImpl: ReturnType<typeof setup>['fetchImpl'],
  call = 0,
) => new Headers(fetchImpl.mock.calls[call]?.[1]?.headers)

describe('createTokenCache', () => {
  test('fetches a token with the refreshToken header from GET /authentication/token', async () => {
    const { cache, fetchImpl } = setup()
    expect(await cache.get()).toEqual({ ok: true, value: tokenReply.token })
    const [url, init] = fetchImpl.mock.calls[0] ?? []
    expect(String(url)).toBe('https://beds24.com/api/v2/authentication/token')
    expect(init?.method ?? 'GET').toBe('GET')
    expect(requestHeaders(fetchImpl).get('refreshToken')).toBe(REFRESH_TOKEN)
    expect(String(url)).not.toContain(REFRESH_TOKEN)
  })

  test('saves the token with its expiry in the store', async () => {
    const { cache, store } = setup()
    await cache.get()
    expect(await store.get()).toEqual({
      token: tokenReply.token,
      expiresAt: new Date(START.getTime() + DAY_MS),
    })
  })

  test('reuses the cached token until shortly before it expires', async () => {
    const { cache, fetchImpl, advance } = setup({
      replies: [json(200, tokenReply), json(200, secondTokenReply)],
    })
    await cache.get()
    advance(DAY_MS - REFRESH_MARGIN_MS - 1)
    expect(await cache.get()).toEqual({ ok: true, value: tokenReply.token })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    advance(1)
    expect(await cache.get()).toEqual({
      ok: true,
      value: secondTokenReply.token,
    })
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  test('uses a fresh token from the store without calling Beds24 (survives a restart)', async () => {
    const stored: AccessToken = {
      token: 'S'.repeat(160),
      expiresAt: new Date(START.getTime() + 3_600_000),
    }
    const { cache, fetchImpl } = setup({
      store: createMemoryTokenStore(stored),
    })
    expect(await cache.get()).toEqual({ ok: true, value: stored.token })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  test('ignores a stored token that is about to expire', async () => {
    const stored: AccessToken = {
      token: 'S'.repeat(160),
      expiresAt: new Date(START.getTime() + REFRESH_MARGIN_MS),
    }
    const { cache, fetchImpl } = setup({
      store: createMemoryTokenStore(stored),
    })
    expect(await cache.get()).toEqual({ ok: true, value: tokenReply.token })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  test('concurrent callers share one refresh', async () => {
    const { cache, fetchImpl } = setup()
    const results = await Promise.all([cache.get(), cache.get(), cache.get()])
    expect(results.every((r) => r.ok && r.value === tokenReply.token)).toBe(
      true,
    )
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  test('invalidate forces one new token, skipping the rejected one in the store', async () => {
    const { cache, fetchImpl } = setup({
      replies: [json(200, tokenReply), json(200, secondTokenReply)],
    })
    await cache.get()
    cache.invalidate(tokenReply.token)
    cache.invalidate(tokenReply.token)
    const results = await Promise.all([cache.get(), cache.get()])
    expect(results.map((r) => r.ok && r.value)).toEqual([
      secondTokenReply.token,
      secondTokenReply.token,
    ])
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  test('a refresh that hands back the refused token value is used, not refetched forever', async () => {
    const { cache, fetchImpl } = setup({
      replies: [json(200, tokenReply), json(200, tokenReply)],
    })
    await cache.get()
    cache.invalidate(tokenReply.token)
    expect(await cache.get()).toEqual({ ok: true, value: tokenReply.token })
    expect(await cache.get()).toEqual({ ok: true, value: tokenReply.token })
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  test('invalidating an old token does not drop a newer one', async () => {
    const { cache, fetchImpl } = setup({
      replies: [json(200, tokenReply), json(200, secondTokenReply)],
    })
    await cache.get()
    cache.invalidate(tokenReply.token)
    await cache.get()
    cache.invalidate(tokenReply.token)
    expect(await cache.get()).toEqual({
      ok: true,
      value: secondTokenReply.token,
    })
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  test.each([400, 401, 403])(
    'a refused refresh token (%i) is unauthorized, without vendor text',
    async (status) => {
      const { cache } = setup({ replies: [json(status, refreshRejectedReply)] })
      const result = await cache.get()
      expect(result).toMatchObject({
        ok: false,
        error: { kind: 'unauthorized' },
      })
      expect(JSON.stringify(result)).not.toContain('Token not valid')
    },
  )

  test('a 200 reply with success false and no token is unauthorized', async () => {
    const { cache } = setup({ replies: [json(200, refreshRejectedReply)] })
    expect(await cache.get()).toMatchObject({
      ok: false,
      error: { kind: 'unauthorized' },
    })
  })

  test('a refused refresh token is remembered: the next calls fail fast without calling Beds24', async () => {
    const { cache, fetchImpl, advance } = setup({
      replies: [json(401, {}), json(200, tokenReply)],
    })
    expect(await cache.get()).toMatchObject({
      ok: false,
      error: { kind: 'unauthorized' },
    })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    advance(REFUSAL_MEMORY_MS - 1)
    expect(await cache.get()).toMatchObject({
      ok: false,
      error: { kind: 'unauthorized' },
    })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    advance(1)
    expect(await cache.get()).toEqual({ ok: true, value: tokenReply.token })
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  test('a refusal that is still refused after the wait is remembered again', async () => {
    const { cache, fetchImpl, advance } = setup({
      replies: [json(401, {}), json(401, {}), json(200, tokenReply)],
    })
    await cache.get()
    advance(REFUSAL_MEMORY_MS)
    await cache.get()
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    await cache.get()
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  test('a fresh token that shows up in the store ends the remembered refusal', async () => {
    const store = createMemoryTokenStore()
    const { cache, fetchImpl } = setup({ replies: [json(401, {})], store })
    await cache.get()
    await store.set({
      token: secondTokenReply.token,
      expiresAt: new Date(START.getTime() + DAY_MS),
    })
    expect(await cache.get()).toEqual({
      ok: true,
      value: secondTokenReply.token,
    })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  test('a network failure is not remembered as a refusal', async () => {
    const { cache, fetchImpl } = setup({
      replies: [
        new Error('x'),
        new Error('x'),
        new Error('x'),
        json(200, tokenReply),
      ],
    })
    await cache.get()
    expect(await cache.get()).toEqual({ ok: true, value: tokenReply.token })
    expect(fetchImpl).toHaveBeenCalledTimes(4)
  })

  test.each([
    ['a body without a token', { expiresIn: 86400 }],
    ['an empty token', { token: '', expiresIn: 86400 }],
    ['a missing expiry', { token: 'x'.repeat(160) }],
    ['a negative expiry', { token: 'x'.repeat(160), expiresIn: -5 }],
  ])('%s is an invalid response', async (_label, body) => {
    const { cache } = setup({ replies: [json(200, body)] })
    expect(await cache.get()).toMatchObject({
      ok: false,
      error: { kind: 'invalid_response' },
    })
  })

  test('a rate-limited refresh is rate_limited', async () => {
    const { cache } = setup({
      replies: [json(429, {}), json(429, {}), json(429, {})],
    })
    expect(await cache.get()).toMatchObject({
      ok: false,
      error: { kind: 'rate_limited' },
    })
  })

  test('a network failure is network, and the next call tries again', async () => {
    const { cache, fetchImpl } = setup({
      replies: [
        new TypeError('fetch failed'),
        new TypeError('fetch failed'),
        new TypeError('fetch failed'),
        json(200, tokenReply),
      ],
    })
    expect(await cache.get()).toMatchObject({
      ok: false,
      error: { kind: 'network' },
    })
    expect(await cache.get()).toEqual({ ok: true, value: tokenReply.token })
    expect(fetchImpl).toHaveBeenCalledTimes(4)
  })

  test('an empty refresh token is unauthorized without calling Beds24', async () => {
    const { cache, fetchImpl } = setup({ refreshToken: '' })
    expect(await cache.get()).toMatchObject({
      ok: false,
      error: { kind: 'unauthorized' },
    })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  test('a store that fails to read or write does not stop the token', async () => {
    const broken: TokenStore = {
      get: () => Promise.reject(new Error('db down')),
      set: () => Promise.reject(new Error('db down')),
    }
    const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true)
    const { cache, fetchImpl } = setup({ store: broken })
    expect(await cache.get()).toEqual({ ok: true, value: tokenReply.token })
    expect(await cache.get()).toEqual({ ok: true, value: tokenReply.token })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const logged = stderr.mock.calls.map((c) => String(c[0])).join('')
    expect(logged).toContain('beds24_token_store_failed')
    expect(logged).not.toContain(tokenReply.token)
    stderr.mockRestore()
  })

  test('never logs the token or the refresh token', async () => {
    const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true)
    const { cache } = setup()
    await cache.get()
    const logged = stdout.mock.calls.map((c) => String(c[0])).join('')
    expect(logged).not.toContain(tokenReply.token)
    expect(logged).not.toContain(REFRESH_TOKEN)
    stdout.mockRestore()
  })
})

describe('createMemoryTokenStore', () => {
  test('starts empty, keeps the last token set, and copies it', async () => {
    const store = createMemoryTokenStore()
    expect(await store.get()).toBeNull()
    const token = { token: 'a', expiresAt: new Date(START) }
    await store.set(token)
    const read = await store.get()
    expect(read).toEqual(token)
    expect(read).not.toBe(token)
  })
})
