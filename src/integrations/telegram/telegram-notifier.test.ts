import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { NotifyMessage } from '#/modules/alerts'
import { createTelegramNotifier } from './telegram-notifier'

const BOT_TOKEN = '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw_x'
const CHAT_ID = '-1001234567890'
const ADMIN_URL = 'https://admin.example.test/admin/alerts/abc'

const MESSAGE: NotifyMessage = {
  title: 'Code not confirmed <b>stay 1ebe43</b>',
  text: 'Door code *unconfirmed* for _stay_ 1ebe43 & [link](x)',
  urgency: 'urgent',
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
  return createTelegramNotifier({
    botToken: BOT_TOKEN,
    chatId: CHAT_ID,
    fetchImpl,
  })
}

function sentBody(fetchImpl: ReturnType<typeof fakeFetch>, call = 0): unknown {
  const init = fetchImpl.mock.calls[call]?.[1]
  return JSON.parse(String(init?.body))
}

let logs: () => string

beforeEach(() => {
  logs = captureLogs()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('createTelegramNotifier', () => {
  test('has the telegram channel', () => {
    expect(notifierWith(fakeFetch()).channel).toBe('telegram')
  })

  test('posts to sendMessage of the bot with the chat id', async () => {
    const fetchImpl = fakeFetch(json(200, { ok: true, result: {} }))

    const result = await notifierWith(fetchImpl).send(MESSAGE)

    expect(result.ok).toBe(true)
    const [url, init] = fetchImpl.mock.calls[0] ?? []
    expect(String(url)).toBe(
      `https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`,
    )
    expect(init?.method).toBe('POST')
    expect(sentBody(fetchImpl)).toMatchObject({ chat_id: CHAT_ID })
  })

  test('sends title and text verbatim as plain text without parse_mode', async () => {
    const fetchImpl = fakeFetch(json(200, { ok: true }))

    await notifierWith(fetchImpl).send(MESSAGE)

    const body = sentBody(fetchImpl) as Record<string, unknown>
    expect(body.text).toBe(`${MESSAGE.title}\n\n${MESSAGE.text}`)
    expect(body).not.toHaveProperty('parse_mode')
    expect(body).not.toHaveProperty('entities')
  })

  test('adds one inline URL button that opens the admin link', async () => {
    const fetchImpl = fakeFetch(json(200, { ok: true }))

    await notifierWith(fetchImpl).send(MESSAGE)

    expect(sentBody(fetchImpl)).toMatchObject({
      reply_markup: {
        inline_keyboard: [[{ text: 'Open in admin', url: ADMIN_URL }]],
      },
    })
  })

  test('has no keyboard and no callback data without an admin link', async () => {
    const fetchImpl = fakeFetch(json(200, { ok: true }))
    const { adminUrl: _omitted, ...withoutUrl } = MESSAGE

    await notifierWith(fetchImpl).send(withoutUrl)

    const raw = JSON.stringify(sentBody(fetchImpl))
    expect(raw).not.toContain('reply_markup')
    expect(raw).not.toContain('callback_data')
  })

  test('cuts a text longer than the Telegram limit instead of failing', async () => {
    const fetchImpl = fakeFetch(json(200, { ok: true }))

    await notifierWith(fetchImpl).send({ ...MESSAGE, text: 'x'.repeat(5000) })

    const body = sentBody(fetchImpl) as { text: string }
    expect(body.text.length).toBeLessThanOrEqual(4096)
  })

  test('counts the limit in UTF-16 units (emoji are two) and never ends on half a surrogate pair', async () => {
    const fetchImpl = fakeFetch(
      json(200, { ok: true }),
      json(200, { ok: true }),
    )
    const emoji = '\u{1F600}'
    await notifierWith(fetchImpl).send({
      ...MESSAGE,
      title: 'T',
      text: emoji.repeat(5000),
    })
    await notifierWith(fetchImpl).send({
      ...MESSAGE,
      title: 'T',
      text: `${'a'.repeat(4092)}${emoji}`,
    })

    const first = (sentBody(fetchImpl, 0) as { text: string }).text
    const second = (sentBody(fetchImpl, 1) as { text: string }).text
    expect(first.length).toBeLessThanOrEqual(4096)
    // 3 units of "T\n\n" + 2046 whole emoji; the 4096th unit would be half of the next one.
    expect(first.length).toBe(4095)
    expect(first.endsWith(emoji)).toBe(true)
    expect(second.length).toBeLessThanOrEqual(4096)
    expect(second.endsWith('a')).toBe(true)
  })

  test('does not retry: the flow owns retries, a repeat could double the alert', async () => {
    const fetchImpl = fakeFetch(json(500, {}), json(200, { ok: true }))

    const result = await notifierWith(fetchImpl).send(MESSAGE)

    expect(result.ok).toBe(false)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  test('treats a 200 reply that says ok: false as unknown', async () => {
    const result = await notifierWith(
      fakeFetch(json(200, { ok: false, description: 'weird' })),
    ).send(MESSAGE)

    expect(result).toEqual({
      ok: false,
      error: { kind: 'unknown', detail: 'telegram reply not ok' },
    })
  })

  test.each([
    [401, 'unauthorized'],
    [403, 'unauthorized'],
    [404, 'unauthorized'],
    [400, 'rejected'],
    [429, 'rate_limited'],
    [500, 'unknown'],
    [502, 'unknown'],
  ])('maps HTTP %i to %s', async (status, kind) => {
    const result = await notifierWith(
      fakeFetch(json(status, { ok: false, description: 'vendor text' })),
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

  test('error details are fixed phrases without vendor text, token or message', async () => {
    const result = await notifierWith(
      fakeFetch(
        json(400, {
          ok: false,
          description: `Bad Request: ${BOT_TOKEN} ${MESSAGE.text}`,
        }),
      ),
    ).send(MESSAGE)

    const raw = JSON.stringify(result)
    expect(raw).not.toContain(BOT_TOKEN)
    expect(raw).not.toContain('Bad Request')
    expect(raw).not.toContain('unconfirmed')
  })

  test.each(['', 'not-a-token', '123/../x:abc'])(
    'refuses a malformed bot token %j without calling fetch',
    async (botToken) => {
      const fetchImpl = fakeFetch()

      const result = await createTelegramNotifier({
        botToken,
        chatId: CHAT_ID,
        fetchImpl,
      }).send(MESSAGE)

      expect(result).toMatchObject({
        ok: false,
        error: { kind: 'unauthorized' },
      })
      expect(fetchImpl).not.toHaveBeenCalled()
    },
  )

  test('no log line holds the bot token, chat id or message text', async () => {
    const failures = [
      json(200, { ok: true }),
      json(401, { ok: false, description: BOT_TOKEN }),
      new TypeError(`fetch failed ${BOT_TOKEN}`),
    ]

    for (const failure of failures) {
      await notifierWith(fakeFetch(failure)).send(MESSAGE)
    }

    const output = logs()
    expect(output).toContain('http_request')
    expect(output).toContain('telegram')
    expect(output).not.toContain(BOT_TOKEN)
    expect(output).not.toContain(BOT_TOKEN.split(':')[1])
    expect(output).not.toContain(CHAT_ID)
    expect(output).not.toContain(MESSAGE.title)
    expect(output).not.toContain('unconfirmed')
    expect(output).not.toContain(ADMIN_URL)
  })
})
