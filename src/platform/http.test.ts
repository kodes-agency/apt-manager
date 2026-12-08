import { afterEach, describe, expect, test, vi } from 'vitest'
import { requestJson, retryAfterSecondsOf } from './http'
import type { HttpOptions } from './http'

const URL_WITH_TOKEN = new URL(
  'https://api.example.test/v2/bookings?token=s3cret',
)

function reply(
  status: number,
  body: string,
  headers: HeadersInit = {},
): Response {
  return new Response(body === '' ? null : body, { status, headers })
}

function fakeFetch(...responses: ReadonlyArray<Response | Error>) {
  const queue = [...responses]
  return vi.fn<typeof fetch>(() => {
    const next = queue.shift()
    if (next === undefined) throw new Error('no more fake responses')
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next)
  })
}

function options(
  fetchImpl: typeof fetch,
  extra: Partial<HttpOptions> = {},
): HttpOptions {
  return {
    service: 'test',
    fetchImpl,
    sleep: () => Promise.resolve(),
    ...extra,
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('requestJson', () => {
  test('returns the parsed JSON body of a 2xx reply', async () => {
    const fetchImpl = fakeFetch(reply(200, '{"data":[1,2]}'))
    const result = await requestJson(URL_WITH_TOKEN, {}, options(fetchImpl))
    expect(result).toMatchObject({
      ok: true,
      value: { status: 200, body: { data: [1, 2] } },
    })
  })

  test('an empty body is null', async () => {
    const result = await requestJson(
      URL_WITH_TOKEN,
      {},
      options(fakeFetch(reply(204, ''))),
    )
    expect(result).toMatchObject({
      ok: true,
      value: { status: 204, body: null },
    })
  })

  test('a non-JSON 2xx body is bad_body, without its text', async () => {
    const result = await requestJson(
      URL_WITH_TOKEN,
      {},
      options(fakeFetch(reply(200, '<html>token=abc'))),
    )
    expect(result).toEqual({
      ok: false,
      error: { kind: 'bad_body', status: 200 },
    })
  })

  test('a 4xx is returned at once as a status failure and not retried', async () => {
    const fetchImpl = fakeFetch(reply(401, '{"error":"token s3cret expired"}'))
    const result = await requestJson(URL_WITH_TOKEN, {}, options(fetchImpl))
    expect(result).toEqual({
      ok: false,
      error: { kind: 'status', status: 401, retryAfterSeconds: null },
    })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  test('a GET is retried after 5xx and network errors, then succeeds', async () => {
    const sleep = vi.fn(() => Promise.resolve())
    const fetchImpl = fakeFetch(
      reply(503, ''),
      new TypeError('fetch failed'),
      reply(200, '{}'),
    )
    const result = await requestJson(
      URL_WITH_TOKEN,
      {},
      options(fetchImpl, { sleep }),
    )
    expect(result.ok).toBe(true)
    expect(fetchImpl).toHaveBeenCalledTimes(3)
    expect(sleep.mock.calls).toEqual([[500], [2_000]])
  })

  test('gives up after the allowed retries and returns the last failure', async () => {
    const fetchImpl = fakeFetch(reply(500, ''), reply(502, ''), reply(503, ''))
    const result = await requestJson(
      URL_WITH_TOKEN,
      {},
      options(fetchImpl, { retries: 2 }),
    )
    expect(result).toEqual({
      ok: false,
      error: { kind: 'status', status: 503, retryAfterSeconds: null },
    })
    expect(fetchImpl).toHaveBeenCalledTimes(3)
  })

  test('a POST is not retried unless the caller says it is idempotent', async () => {
    const once = fakeFetch(reply(503, ''), reply(200, '{}'))
    const posted = await requestJson(
      URL_WITH_TOKEN,
      { method: 'POST' },
      options(once),
    )
    expect(posted.ok).toBe(false)
    expect(once).toHaveBeenCalledTimes(1)

    const twice = fakeFetch(reply(503, ''), reply(200, '{}'))
    const repeated = await requestJson(
      URL_WITH_TOKEN,
      { method: 'POST' },
      options(twice, { idempotent: true }),
    )
    expect(repeated.ok).toBe(true)
    expect(twice).toHaveBeenCalledTimes(2)
  })

  test('a 429 waits for Retry-After, capped at 30 seconds', async () => {
    const sleep = vi.fn(() => Promise.resolve())
    const fetchImpl = fakeFetch(
      reply(429, '', { 'retry-after': '3' }),
      reply(429, '', { 'retry-after': '600' }),
      reply(200, '{}'),
    )
    await requestJson(URL_WITH_TOKEN, {}, options(fetchImpl, { sleep }))
    expect(sleep.mock.calls).toEqual([[3_000], [30_000]])
  })

  test('a timeout is reported as timeout', async () => {
    const fetchImpl = fakeFetch(
      new DOMException('signal timed out', 'TimeoutError'),
    )
    const result = await requestJson(
      URL_WITH_TOKEN,
      {},
      options(fetchImpl, { retries: 0 }),
    )
    expect(result).toEqual({ ok: false, error: { kind: 'timeout' } })
  })

  test('passes an abort signal so a hung request ends', async () => {
    const fetchImpl = fakeFetch(reply(200, '{}'))
    await requestJson(URL_WITH_TOKEN, { method: 'GET' }, options(fetchImpl))
    expect(fetchImpl.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal)
  })

  test('logs host and path only: no query string, headers or body', async () => {
    const write = vi
      .spyOn(process.stdout, 'write')
      .mockImplementation(() => true)
    const fetchImpl = fakeFetch(reply(200, '{"secret":"body-value"}'))
    await requestJson(
      URL_WITH_TOKEN,
      { headers: { token: 'header-value' } },
      options(fetchImpl),
    )
    const logged = write.mock.calls.map(([line]) => String(line)).join('')
    expect(logged).toContain('"path":"/v2/bookings"')
    expect(logged).toContain('"host":"api.example.test"')
    expect(logged).not.toContain('s3cret')
    expect(logged).not.toContain('header-value')
    expect(logged).not.toContain('body-value')
  })
})

describe('requestJson: failures while reading the body', () => {
  function replyWithFailingBody(error: Error): Response {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"partial":'))
        controller.error(error)
      },
    })
    return new Response(body, { status: 200 })
  }

  test('a timeout during the body is a timeout failure, not a thrown error', async () => {
    const fetchImpl = fakeFetch(
      replyWithFailingBody(
        new DOMException('signal timed out', 'TimeoutError'),
      ),
    )
    const result = await requestJson(
      URL_WITH_TOKEN,
      {},
      options(fetchImpl, { retries: 0 }),
    )
    expect(result).toEqual({ ok: false, error: { kind: 'timeout' } })
  })

  test('a connection cut during the body is a network failure and is retried for a GET', async () => {
    const fetchImpl = fakeFetch(
      replyWithFailingBody(new TypeError('terminated')),
      reply(200, '{"ok":true}'),
    )
    const result = await requestJson(URL_WITH_TOKEN, {}, options(fetchImpl))
    expect(result).toMatchObject({ ok: true, value: { body: { ok: true } } })
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })
})

describe('requestJson: logPath', () => {
  test('logs the given label instead of a path that holds a secret', async () => {
    const write = vi
      .spyOn(process.stdout, 'write')
      .mockImplementation(() => true)
    const fetchImpl = fakeFetch(reply(200, '{}'))
    await requestJson(
      new URL(
        'https://api.telegram.example/bot123456:SECRET-TOKEN/sendMessage',
      ),
      { method: 'POST' },
      options(fetchImpl, { logPath: '/bot<redacted>/sendMessage' }),
    )
    const logged = write.mock.calls.map(([line]) => String(line)).join('')
    expect(logged).toContain('"path":"/bot<redacted>/sendMessage"')
    expect(logged).not.toContain('SECRET-TOKEN')
  })
})

describe('retryAfterSecondsOf', () => {
  test.each([
    ['5', 5],
    [' 12 ', 12],
    [null, null],
    ['', null],
    ['Wed, 21 Oct 2026 07:28:00 GMT', null],
    ['-1', null],
    ['1.5', null],
  ])('%j → %j', (value, expected) => {
    expect(retryAfterSecondsOf(value)).toBe(expected)
  })
})
