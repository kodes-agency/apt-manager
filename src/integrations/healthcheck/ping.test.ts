import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { pingHealthcheck } from './ping'

const PING_ID = '3f2b8c1e-7a44-4d0e-9c55-0123456789ab'
const PING_URL = `https://hc-ping.example.test/${PING_ID}?token=s3cret`

function fakeFetch(...responses: ReadonlyArray<Response | Error>) {
  const queue = [...responses]
  return vi.fn<typeof fetch>(() => {
    const next = queue.shift()
    if (next === undefined) throw new Error('no more fake responses')
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next)
  })
}

let logs: () => string

beforeEach(() => {
  const lines: string[] = []
  const collect = (chunk: unknown): boolean => {
    lines.push(String(chunk))
    return true
  }
  vi.spyOn(process.stdout, 'write').mockImplementation(collect)
  vi.spyOn(process.stderr, 'write').mockImplementation(collect)
  logs = () => lines.join('')
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('pingHealthcheck', () => {
  test('sends a GET to the configured URL', async () => {
    const fetchImpl = fakeFetch(new Response('OK', { status: 200 }))

    const result = await pingHealthcheck({ url: PING_URL, fetchImpl })

    expect(result).toEqual({ ok: true, value: undefined })
    const [url, init] = fetchImpl.mock.calls[0] ?? []
    expect(String(url)).toBe(PING_URL)
    expect(init?.method ?? 'GET').toBe('GET')
  })

  test('a plain-text 2xx is logged as its status, not as a bad body', async () => {
    const fetchImpl = fakeFetch(new Response('OK', { status: 200 }))

    await pingHealthcheck({ url: PING_URL, fetchImpl })

    expect(logs()).toContain('"outcome":"200"')
    expect(logs()).not.toContain('bad_body')
  })

  test.each([
    ['plain text OK', new Response('OK', { status: 200 })],
    ['an empty reply', new Response(null, { status: 200 })],
    ['a JSON reply', new Response('{"ok":true}', { status: 200 })],
    ['a 202', new Response('accepted', { status: 202 })],
  ])('succeeds on %s', async (_name, response) => {
    const result = await pingHealthcheck({
      url: PING_URL,
      fetchImpl: fakeFetch(response),
    })

    expect(result.ok).toBe(true)
  })

  test('does not retry a failed ping', async () => {
    const fetchImpl = fakeFetch(
      new Response('', { status: 500 }),
      new Response('OK', { status: 200 }),
    )

    const result = await pingHealthcheck({ url: PING_URL, fetchImpl })

    expect(result).toMatchObject({ ok: false, error: { kind: 'status' } })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  test('maps a refused ping (404, 429) to a status failure', async () => {
    for (const status of [404, 429]) {
      const result = await pingHealthcheck({
        url: PING_URL,
        fetchImpl: fakeFetch(new Response('', { status })),
      })
      expect(result).toMatchObject({ ok: false, error: { kind: 'status' } })
    }
  })

  test('maps a network failure and a timeout to network', async () => {
    const timeout = new DOMException('t', 'TimeoutError')
    for (const failure of [new TypeError('fetch failed'), timeout]) {
      const result = await pingHealthcheck({
        url: PING_URL,
        fetchImpl: fakeFetch(failure),
      })
      expect(result).toMatchObject({ ok: false, error: { kind: 'network' } })
    }
  })

  test.each(['', 'not a url', 'http://hc.example.test/x', 'ftp://x/y'])(
    'refuses %j without calling fetch',
    async (url) => {
      const fetchImpl = fakeFetch()

      const result = await pingHealthcheck({ url, fetchImpl })

      expect(result).toMatchObject({
        ok: false,
        error: { kind: 'invalid_url' },
      })
      expect(fetchImpl).not.toHaveBeenCalled()
    },
  )

  test('no log line or error holds the ping path or query', async () => {
    const results = [
      await pingHealthcheck({
        url: PING_URL,
        fetchImpl: fakeFetch(new Response('OK')),
      }),
      await pingHealthcheck({
        url: PING_URL,
        fetchImpl: fakeFetch(new Response('', { status: 404 })),
      }),
      await pingHealthcheck({
        url: PING_URL,
        fetchImpl: fakeFetch(new TypeError(`failed ${PING_URL}`)),
      }),
    ]

    const output = logs() + JSON.stringify(results)
    expect(output).toContain('http_request')
    expect(output).toContain('healthcheck')
    expect(output).not.toContain(PING_ID)
    expect(output).not.toContain('s3cret')
  })
})
