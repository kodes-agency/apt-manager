import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { NotifyMessage } from '#/modules/alerts'
import { createResendNotifier } from './resend-notifier'

const API_KEY = 're_TestKey0123456789abcdefXYZ'
const FROM = 'Apartments <alerts@mail.example.test>'
const TO = 'owner@example.test'
const ADMIN_URL = 'https://admin.example.test/admin/alerts/abc'

const MESSAGE: NotifyMessage = {
  title: 'Check-in missing <script>x</script>',
  text: 'Stay 1ebe43 has no check-in. <b>Not HTML</b> & more',
  urgency: 'normal',
  adminUrl: ADMIN_URL,
}

function json(status: number, body: unknown, headers: HeadersInit = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })
}

function fakeFetch(...responses: ReadonlyArray<Response | Error>) {
  const queue = [...responses]
  return vi.fn<typeof fetch>(() => {
    const next = queue.shift()
    if (next === undefined) throw new Error('no more fake responses')
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next)
  })
}

function captureLogs(): () => string {
  const lines: string[] = []
  const collect = (chunk: unknown): boolean => {
    lines.push(String(chunk))
    return true
  }
  vi.spyOn(process.stdout, 'write').mockImplementation(collect)
  vi.spyOn(process.stderr, 'write').mockImplementation(collect)
  return () => lines.join('')
}

function notifierWith(fetchImpl: typeof fetch) {
  return createResendNotifier({
    apiKey: API_KEY,
    from: FROM,
    to: TO,
    fetchImpl,
    sleep: () => Promise.resolve(),
  })
}

function sent(fetchImpl: ReturnType<typeof fakeFetch>) {
  const [url, init] = fetchImpl.mock.calls[0] ?? []
  return {
    url: String(url),
    init,
    body: JSON.parse(String(init?.body)) as Record<string, unknown>,
  }
}

let logs: () => string

beforeEach(() => {
  logs = captureLogs()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('createResendNotifier', () => {
  test('has the email channel', () => {
    expect(notifierWith(fakeFetch()).channel).toBe('email')
  })

  test('posts to /emails with the bearer key, sender and recipient', async () => {
    const fetchImpl = fakeFetch(json(200, { id: 'abc' }))

    const result = await notifierWith(fetchImpl).send(MESSAGE)

    expect(result.ok).toBe(true)
    const { url, init, body } = sent(fetchImpl)
    expect(url).toBe('https://api.resend.com/emails')
    expect(init?.method).toBe('POST')
    expect(new Headers(init?.headers).get('authorization')).toBe(
      `Bearer ${API_KEY}`,
    )
    expect(body).toMatchObject({ from: FROM, to: [TO] })
  })

  test('uses the title as subject and sends plain text only', async () => {
    const fetchImpl = fakeFetch(json(200, { id: 'abc' }))

    await notifierWith(fetchImpl).send(MESSAGE)

    const { body } = sent(fetchImpl)
    expect(body.subject).toBe(MESSAGE.title)
    expect(body.text).toContain(MESSAGE.text)
    expect(body).not.toHaveProperty('html')
    expect(body).not.toHaveProperty('react')
  })

  test('appends the admin link as text', async () => {
    const fetchImpl = fakeFetch(json(200, { id: 'abc' }))

    await notifierWith(fetchImpl).send(MESSAGE)

    expect(String(sent(fetchImpl).body.text)).toMatch(
      new RegExp(`${ADMIN_URL}$`),
    )
  })

  test('does not repeat an admin link the text already ends with', async () => {
    const fetchImpl = fakeFetch(json(200, { id: 'abc' }))

    await notifierWith(fetchImpl).send({
      ...MESSAGE,
      text: `Stay 1ebe43.\n${ADMIN_URL}`,
    })

    const text = String(sent(fetchImpl).body.text)
    expect(text.split(ADMIN_URL)).toHaveLength(2)
  })

  test('sends the text alone when there is no admin link', async () => {
    const fetchImpl = fakeFetch(json(200, { id: 'abc' }))
    const { adminUrl: _omitted, ...withoutUrl } = MESSAGE

    await notifierWith(fetchImpl).send(withoutUrl)

    expect(sent(fetchImpl).body.text).toBe(MESSAGE.text)
  })

  test('keeps a line break out of the subject', async () => {
    const fetchImpl = fakeFetch(json(200, { id: 'abc' }))

    await notifierWith(fetchImpl).send({ ...MESSAGE, title: 'A\r\nBcc: x' })

    expect(sent(fetchImpl).body.subject).toBe('A Bcc: x')
  })

  test('does not retry without an idempotency key', async () => {
    const fetchImpl = fakeFetch(json(500, {}), json(200, { id: 'abc' }))

    const result = await notifierWith(fetchImpl).send(MESSAGE)

    expect(result.ok).toBe(false)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(
      new Headers(sent(fetchImpl).init?.headers).has('idempotency-key'),
    ).toBe(false)
  })

  test('treats a 200 reply without an id as unknown', async () => {
    const result = await notifierWith(fakeFetch(json(200, {}))).send(MESSAGE)

    expect(result).toEqual({
      ok: false,
      error: { kind: 'unknown', detail: 'resend reply not understood' },
    })
  })

  test.each([
    [401, 'unauthorized'],
    [403, 'unauthorized'],
    [400, 'rejected'],
    [422, 'rejected'],
    [429, 'rate_limited'],
    [500, 'unknown'],
    [503, 'unknown'],
  ])('maps HTTP %i to %s', async (status, kind) => {
    const result = await notifierWith(
      fakeFetch(json(status, { name: 'x', message: 'vendor text' })),
    ).send(MESSAGE)

    expect(result).toMatchObject({ ok: false, error: { kind } })
  })

  test('maps a network failure and a timeout to network', async () => {
    const timeout = new DOMException('t', 'TimeoutError')
    for (const failure of [new TypeError('fetch failed'), timeout]) {
      const result = await notifierWith(fakeFetch(failure)).send(MESSAGE)
      expect(result).toMatchObject({ ok: false, error: { kind: 'network' } })
    }
  })

  test('maps a reply that is not JSON to unknown', async () => {
    const result = await notifierWith(
      fakeFetch(new Response('<html>oops</html>', { status: 200 })),
    ).send(MESSAGE)

    expect(result).toMatchObject({ ok: false, error: { kind: 'unknown' } })
  })

  test('error details hold no vendor text, key, address or message', async () => {
    const result = await notifierWith(
      fakeFetch(json(422, { message: `bad ${TO} ${API_KEY} ${MESSAGE.text}` })),
    ).send(MESSAGE)

    const raw = JSON.stringify(result)
    for (const secret of [API_KEY, TO, 'alerts@mail', 'bad ', 'Stay 1ebe43']) {
      expect(raw).not.toContain(secret)
    }
  })

  test('no log line holds the API key, an address or the message', async () => {
    const failures = [
      json(200, { id: 'abc' }),
      json(401, { message: API_KEY }),
      new TypeError(`fetch failed ${API_KEY} ${TO}`),
    ]

    for (const failure of failures) {
      await notifierWith(fakeFetch(failure)).send(MESSAGE)
    }

    const output = logs()
    expect(output).toContain('http_request')
    expect(output).toContain('resend')
    for (const secret of [
      API_KEY,
      TO,
      'alerts@mail.example.test',
      MESSAGE.title,
      'Stay 1ebe43',
      ADMIN_URL,
    ]) {
      expect(output).not.toContain(secret)
    }
  })
})

describe('idempotency key', () => {
  const KEYED: NotifyMessage = {
    ...MESSAGE,
    idempotencyKey: 'alert-123:email:1',
  }

  test('is sent as the Idempotency-Key header', async () => {
    const fetchImpl = fakeFetch(json(200, { id: 'e1' }))
    await notifierWith(fetchImpl).send(KEYED)
    const headers = new Headers(sent(fetchImpl).init?.headers)
    expect(headers.get('idempotency-key')).toBe('alert-123:email:1')
  })

  test('without a key there is no header and no retry (a repeat could send the mail twice)', async () => {
    const fetchImpl = fakeFetch(json(500, {}), json(200, { id: 'e1' }))
    const result = await notifierWith(fetchImpl).send(MESSAGE)
    expect(
      new Headers(sent(fetchImpl).init?.headers).has('idempotency-key'),
    ).toBe(false)
    expect(result.ok).toBe(false)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  test('with a key a network failure or a 5xx is retried, with the same key', async () => {
    const fetchImpl = fakeFetch(
      new TypeError('fetch failed'),
      json(503, {}),
      json(200, { id: 'e1' }),
    )
    const result = await notifierWith(fetchImpl).send(KEYED)
    expect(result.ok).toBe(true)
    expect(fetchImpl).toHaveBeenCalledTimes(3)
    const keys = fetchImpl.mock.calls.map(([, init]) =>
      new Headers(init?.headers).get('idempotency-key'),
    )
    expect(keys).toEqual([
      'alert-123:email:1',
      'alert-123:email:1',
      'alert-123:email:1',
    ])
  })

  test('a 4xx is not retried', async () => {
    const fetchImpl = fakeFetch(json(422, {}), json(200, { id: 'e1' }))
    const result = await notifierWith(fetchImpl).send(KEYED)
    expect(result).toMatchObject({ ok: false, error: { kind: 'rejected' } })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  test.each([
    ['empty', ''],
    ['over 256 characters', 'k'.repeat(257)],
    ['with a line break', 'a\nb'],
    ['with non-ASCII', 'caf\u00e9'],
  ])(
    'a key that is %s is not sent (and nothing is retried)',
    async (_l, key) => {
      const fetchImpl = fakeFetch(json(500, {}), json(200, { id: 'e1' }))
      await notifierWith(fetchImpl).send({ ...MESSAGE, idempotencyKey: key })
      expect(
        new Headers(sent(fetchImpl).init?.headers).has('idempotency-key'),
      ).toBe(false)
      expect(fetchImpl).toHaveBeenCalledTimes(1)
    },
  )
})
