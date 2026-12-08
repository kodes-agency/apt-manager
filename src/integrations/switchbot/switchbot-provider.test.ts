import { createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { ProviderCodeRequest, ProviderError } from '#/modules/access'
import {
  SWITCHBOT_DAILY_CALL_LIMIT,
  createSwitchBotProvider,
} from './switchbot-provider'
import type { SwitchBotConfig } from './switchbot-provider'

// Fake credentials only: the fixtures were encrypted with this secret. Nothing here talks to SwitchBot.
const TOKEN = 'fixture-token-not-real-0123456789'
const SECRET = '00112233445566778899aabbccddeeff'
const NOW = Date.UTC(2026, 11, 8, 10, 30, 0, 123)
const NONCE = '3f2b6a52-1d6e-4c55-9a3b-7c1b0e5f9d21'
const KEYPAD = 'C1A2B3C4D5E6'
const LOCK = 'D0A1B2C3D4E5'
const API = 'https://api.switch-bot.com'
const LISTED_PIN = '48213597'
const NEW_PIN = '73920584'

function fixture(name: string): string {
  return readFileSync(
    new URL(`../../../test/fixtures/switchbot/${name}`, import.meta.url),
    'utf8',
  )
}

const json = (body: string, status = 200): Response =>
  new Response(body, {
    status,
    headers: { 'content-type': 'application/json' },
  })

interface Call {
  readonly url: string
  readonly init: RequestInit
}

function fakeFetch(...replies: ReadonlyArray<Response | Error>) {
  const queue = [...replies]
  const calls: Call[] = []
  const impl = vi.fn<typeof fetch>((input, init) => {
    calls.push({ url: String(input), init: init ?? {} })
    const next = queue.shift()
    if (next === undefined) throw new Error('no more fake replies')
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next)
  })
  return { impl, calls }
}

function provider(
  fetchImpl: typeof fetch,
  extra: Partial<SwitchBotConfig> = {},
) {
  return createSwitchBotProvider({
    token: TOKEN,
    secret: SECRET,
    fetchImpl,
    now: () => NOW,
    nonce: () => NONCE,
    sleep: () => Promise.resolve(),
    ...extra,
  })
}

const REQUEST: ProviderCodeRequest = {
  name: 'aptm-d-abc-2',
  pin: NEW_PIN,
  startsAt: new Date('2026-12-10T12:00:00Z'),
  endsAt: new Date('2026-12-14T09:00:00Z'),
}

function headersOf(call: Call | undefined): Headers {
  return new Headers(call?.init.headers)
}

function bodyOf(call: Call | undefined): unknown {
  return JSON.parse(String(call?.init.body))
}

let logged: string[] = []

beforeEach(() => {
  logged = []
  const capture = (chunk: string | Uint8Array): boolean => {
    logged.push(String(chunk))
    return true
  }
  vi.spyOn(process.stdout, 'write').mockImplementation(capture)
  vi.spyOn(process.stderr, 'write').mockImplementation(capture)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('request signing', () => {
  test('every request carries Authorization, sign, t and nonce as documented', async () => {
    const { impl, calls } = fakeFetch(json(fixture('devices-list.json')))

    await provider(impl).listCodes()

    const headers = headersOf(calls[0])
    const expected = createHmac('sha256', SECRET)
      .update(`${TOKEN}${String(NOW)}${NONCE}`)
      .digest('base64')
    expect(headers.get('authorization')).toBe(TOKEN)
    expect(headers.get('t')).toBe(String(NOW))
    expect(headers.get('nonce')).toBe(NONCE)
    expect(headers.get('sign')).toBe(expected)
  })

  test('without an injected nonce each request gets a fresh random UUID', async () => {
    const { impl, calls } = fakeFetch(
      json(fixture('devices-list.json')),
      json(fixture('devices-list.json')),
    )
    const sut = provider(impl, { nonce: undefined })

    await sut.listCodes()
    await sut.listCodes()

    const [first, second] = calls.map((call) => headersOf(call).get('nonce'))
    expect(first).toMatch(/^[0-9a-f-]{36}$/)
    expect(second).toMatch(/^[0-9a-f-]{36}$/)
    expect(first).not.toBe(second)
  })
})

describe('listCodes', () => {
  test('makes one GET /v1.1/devices', async () => {
    const { impl, calls } = fakeFetch(json(fixture('devices-list.json')))

    await provider(impl).listCodes()

    expect(calls).toHaveLength(1)
    expect(calls[0]?.url).toBe(`${API}/v1.1/devices`)
    expect(calls[0]?.init.method ?? 'GET').toBe('GET')
  })

  test('has an entry for every keypad that sent a key list and none for locks or hubs', async () => {
    const { impl } = fakeFetch(json(fixture('devices-list.json')))

    const result = await provider(impl).listCodes()

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect([...result.value.keys()].sort()).toEqual(
      ['C1A2B3C4D5E6', 'C9B8A7F6E5D4'].sort(),
    )
    expect(result.value.get('C9B8A7F6E5D4')).toEqual([])
    expect(result.value.has(LOCK)).toBe(false)
  })

  // L3-03: a keypad whose reply carries no key list (a bad or partial read) is unknown, not "every code gone": it
  // is left out of the map, so the reconciler moves no grant of it and the page keeps showing a confirmed code.
  test.each([
    [
      'no keyList field',
      { deviceId: 'CAFE01020304', deviceType: 'Keypad Vision' },
    ],
    [
      'a null keyList',
      { deviceId: 'CAFE01020304', deviceType: 'Keypad Vision', keyList: null },
    ],
  ])(
    'a keypad with %s is left out of the key list, and the others stay',
    async (_label, keypad) => {
      const { impl } = fakeFetch(
        json(
          JSON.stringify({
            statusCode: 100,
            body: {
              deviceList: [
                { deviceId: KEYPAD, deviceType: 'Keypad Touch', keyList: [] },
                keypad,
              ],
            },
            message: 'success',
          }),
        ),
      )

      const result = await provider(impl).listCodes()

      expect(result.ok && [...result.value.keys()]).toEqual([KEYPAD])
      const line = logged.find((l) =>
        l.includes('switchbot_keypad_no_key_list'),
      )
      expect(line).toBeDefined()
      expect(JSON.parse(String(line))).toMatchObject({ keypads: 1 })
    },
  )

  test('a keypad that sent an empty key list is a keypad with no codes, not unknown', async () => {
    const { impl } = fakeFetch(
      json(
        JSON.stringify({
          statusCode: 100,
          body: {
            deviceList: [
              { deviceId: KEYPAD, deviceType: 'Keypad Touch', keyList: [] },
            ],
          },
          message: 'success',
        }),
      ),
    )

    const result = await provider(impl).listCodes()

    expect(result.ok && result.value.get(KEYPAD)).toEqual([])
    expect(logged.join('')).not.toContain('switchbot_keypad_no_key_list')
  })

  test('turns key ids into strings and decrypts each PIN, null when it cannot', async () => {
    const { impl } = fakeFetch(json(fixture('devices-list.json')))

    const result = await provider(impl).listCodes()

    expect(result.ok && result.value.get(KEYPAD)).toEqual([
      { id: '3', name: 'aptm-d-abc-1', status: 'normal', pin: LISTED_PIN },
      { id: '4', name: 'Cleaner', status: 'normal', pin: null },
      { id: '5', name: 'aptm-d-xyz-2', status: 'expired', pin: '90817263' },
    ])
  })

  test('every PIN is null with a wrong secret, and nothing throws', async () => {
    const { impl } = fakeFetch(json(fixture('devices-list.json')))

    const result = await provider(impl, {
      secret: '0f1e2d3c4b5a69788796a5b4c3d2e1f0',
    }).listCodes()

    const codes = result.ok ? (result.value.get(KEYPAD) ?? []) : []
    expect(codes.map((code) => code.pin)).toEqual([null, null, null])
  })

  test('a device that carries a keyList counts as a keypad whatever its type name', async () => {
    const body = {
      statusCode: 100,
      body: {
        deviceList: [
          {
            deviceId: 'ABCDEF012345',
            deviceType: 'Lock Vision Pro',
            keyList: [],
          },
        ],
      },
      message: 'success',
    }
    const { impl } = fakeFetch(json(JSON.stringify(body)))

    const result = await provider(impl).listCodes()

    expect(result.ok && [...result.value.keys()]).toEqual(['ABCDEF012345'])
  })

  const listBody = (
    keyList: ReadonlyArray<unknown>,
    extraDevices: ReadonlyArray<unknown> = [],
  ) =>
    json(
      JSON.stringify({
        statusCode: 100,
        body: {
          deviceList: [
            { deviceId: KEYPAD, deviceType: 'Keypad Touch', keyList },
            ...extraDevices,
          ],
        },
        message: 'success',
      }),
    )
  const goodKey = {
    id: 3,
    name: 'aptm-d-abc-1',
    status: 'normal',
    password: 'h3LKnP5x1Osn5ApCy6w3mg==',
    iv: '0f0e0d0c0b0a09080706050403020100',
  }

  // The docs list only "normal" and "expired". An entry we cannot place is skipped (never guessed as "normal": that
  // would claim a code is live on the keypad), and the rest of every keypad still comes back. The skip is counted in
  // a log line so the owner can see it; the flow sees the code as missing.
  test.each([
    ['an unknown status', { id: 9, name: 'Owner', status: 'paused' }],
    ['no name', { id: 9, status: 'normal' }],
    ['a non-string name', { id: 9, name: 7, status: 'normal' }],
    ['no id', { name: 'Owner', status: 'normal' }],
  ])(
    'one key with %s is skipped and logged by count, the others stay',
    async (_l, bad) => {
      const { impl } = fakeFetch(
        listBody([goodKey, bad, { ...goodKey, id: 4, name: 'aptm-d-abc-2' }]),
      )

      const result = await provider(impl).listCodes()

      expect(result.ok && result.value.get(KEYPAD)?.map((c) => c.id)).toEqual([
        '3',
        '4',
      ])
      const line = logged.find((l) => l.includes('switchbot_key_skipped'))
      expect(line).toBeDefined()
      expect(JSON.parse(String(line))).toMatchObject({
        skippedKeys: 1,
        skippedDevices: 0,
      })
      expect(logged.join('')).not.toContain('Owner')
      expect(logged.join('')).not.toContain('paused')
    },
  )

  test('a device that is not readable is skipped, the other keypads stay', async () => {
    const { impl } = fakeFetch(
      listBody(
        [goodKey],
        [{ deviceType: 'Keypad Touch', keyList: [] }, 'nonsense'],
      ),
    )

    const result = await provider(impl).listCodes()

    expect(result.ok && [...result.value.keys()]).toEqual([KEYPAD])
    expect(
      JSON.parse(
        String(logged.find((l) => l.includes('switchbot_key_skipped'))),
      ),
    ).toMatchObject({
      skippedDevices: 2,
    })
  })

  test('no skip line when everything is readable', async () => {
    const { impl } = fakeFetch(listBody([goodKey]))
    await provider(impl).listCodes()
    expect(logged.join('')).not.toContain('switchbot_key_skipped')
  })

  test('a reply whose deviceList is not a list still fails the call', async () => {
    const body = { statusCode: 100, body: { deviceList: 'x' }, message: 'ok' }
    const { impl } = fakeFetch(json(JSON.stringify(body)))

    expect(await provider(impl).listCodes()).toEqual({
      ok: false,
      error: { kind: 'unknown', detail: 'switchbot device list not readable' },
    })
  })

  test('with an own-code prefix only codes with that prefix are decrypted', async () => {
    const { impl } = fakeFetch(json(fixture('devices-list.json')))
    const result = await provider(impl, { ownCodePrefix: 'aptm-' }).listCodes()
    expect(
      result.ok && result.value.get(KEYPAD)?.map((c) => [c.name, c.pin]),
    ).toEqual([
      ['aptm-d-abc-1', LISTED_PIN],
      ['Cleaner', null],
      ['aptm-d-xyz-2', '90817263'],
    ])

    const other = fakeFetch(json(fixture('devices-list.json')))
    const none = await provider(other.impl, {
      ownCodePrefix: 'zzz-',
    }).listCodes()
    expect(none.ok && none.value.get(KEYPAD)?.map((c) => c.pin)).toEqual([
      null,
      null,
      null,
    ])
  })

  test('retries a 5xx (GET is safe to repeat) and then succeeds', async () => {
    const { impl, calls } = fakeFetch(
      json('{}', 503),
      json(fixture('devices-list.json')),
    )

    const result = await provider(impl).listCodes()

    expect(result.ok).toBe(true)
    expect(calls).toHaveLength(2)
  })
})

describe('error mapping', () => {
  const cases: ReadonlyArray<
    readonly [string, () => Response | Error, ProviderError]
  > = [
    [
      'statusCode 171',
      () => json(fixture('error-171-hub-offline.json')),
      { kind: 'hub_offline', detail: 'switchbot hub offline' },
    ],
    [
      'statusCode 161',
      () => json(fixture('error-161-device-offline.json')),
      { kind: 'device_offline', detail: 'switchbot device offline' },
    ],
    [
      'statusCode 152',
      () => json(fixture('error-152-device-not-found.json')),
      { kind: 'device_not_found', detail: 'switchbot device not found' },
    ],
    [
      'statusCode 190',
      () => json(fixture('error-190-internal.json')),
      { kind: 'unknown', detail: 'switchbot device internal error' },
    ],
    [
      'statusCode 151',
      () => json('{"statusCode":151,"body":{},"message":"device type error"}'),
      { kind: 'unknown', detail: 'switchbot device type error' },
    ],
    [
      'statusCode 160',
      () => json('{"statusCode":160,"body":{},"message":"x"}'),
      { kind: 'unknown', detail: 'switchbot command not supported' },
    ],
    [
      'an unknown statusCode',
      () => json('{"statusCode":999,"body":{},"message":"x"}'),
      { kind: 'unknown', detail: 'switchbot refused the request' },
    ],
    [
      'HTTP 401',
      () => json('{"message":"Unauthorized"}', 401),
      { kind: 'unauthorized', detail: 'switchbot refused the credentials' },
    ],
    [
      'HTTP 403',
      () => json('{"message":"Forbidden"}', 403),
      { kind: 'unauthorized', detail: 'switchbot refused the credentials' },
    ],
    [
      'HTTP 429',
      () => json('{}', 429),
      { kind: 'rate_limited', detail: 'switchbot rate limit' },
    ],
    [
      'HTTP 500',
      () => json('{}', 500),
      { kind: 'unknown', detail: 'switchbot server error' },
    ],
    [
      'HTTP 400',
      () => json('{}', 400),
      { kind: 'unknown', detail: 'switchbot rejected the request' },
    ],
    [
      'a network failure',
      () => new TypeError('fetch failed'),
      { kind: 'network', detail: 'switchbot not reachable' },
    ],
    [
      'a timeout',
      () => new DOMException('timed out', 'TimeoutError'),
      { kind: 'network', detail: 'switchbot timed out' },
    ],
    [
      'a body that is not JSON',
      () => new Response('<html>oops</html>', { status: 200 }),
      { kind: 'unknown', detail: 'switchbot reply not readable' },
    ],
    [
      'a JSON body without statusCode',
      () => json('{"hello":"world"}'),
      { kind: 'unknown', detail: 'switchbot reply not readable' },
    ],
  ]

  test.each(cases)('createCode maps %s', async (_label, reply, expected) => {
    const { impl } = fakeFetch(reply())

    expect(await provider(impl).createCode(KEYPAD, REQUEST)).toEqual({
      ok: false,
      error: expected,
    })
  })

  test.each(cases)('listCodes maps %s', async (_label, reply, expected) => {
    // GETs retry transient failures; give each attempt the same reply.
    const { impl } = fakeFetch(reply(), reply(), reply())

    expect(await provider(impl).listCodes()).toEqual({
      ok: false,
      error: expected,
    })
  })
})

describe('createCode', () => {
  test('POSTs createKey with a timeLimit code, the PIN and start/end in Unix seconds', async () => {
    const { impl, calls } = fakeFetch(json(fixture('command-accepted.json')))

    const result = await provider(impl).createCode(KEYPAD, REQUEST)

    expect(result).toEqual({ ok: true, value: undefined })
    expect(calls[0]?.url).toBe(`${API}/v1.1/devices/${KEYPAD}/commands`)
    expect(calls[0]?.init.method).toBe('POST')
    expect(headersOf(calls[0]).get('content-type')).toBe(
      'application/json; charset=utf8',
    )
    expect(bodyOf(calls[0])).toEqual({
      commandType: 'command',
      command: 'createKey',
      parameter: {
        name: 'aptm-d-abc-2',
        type: 'timeLimit',
        password: NEW_PIN,
        startTime: 1_796_904_000,
        endTime: 1_797_238_800,
      },
    })
  })

  test('start and end are 10-digit timestamps, rounded down to the second', async () => {
    const { impl, calls } = fakeFetch(json(fixture('command-accepted.json')))

    await provider(impl).createCode(KEYPAD, {
      ...REQUEST,
      startsAt: new Date('2026-12-10T12:00:00.999Z'),
    })

    const body = bodyOf(calls[0]) as {
      parameter: { startTime: number; endTime: number }
    }
    expect(String(body.parameter.startTime)).toMatch(/^[0-9]{10}$/)
    expect(body.parameter.startTime).toBe(1_796_904_000)
  })

  test('an accepted command with an empty body (seen in the field) is still success', async () => {
    const { impl } = fakeFetch(
      json(fixture('command-accepted-empty-body.json')),
    )

    expect(await provider(impl).createCode(KEYPAD, REQUEST)).toEqual({
      ok: true,
      value: undefined,
    })
  })

  test('is never retried: a lost reply could make a second code', async () => {
    const { impl, calls } = fakeFetch(json('{}', 503), json('{}', 503))

    const result = await provider(impl).createCode(KEYPAD, REQUEST)

    expect(result.ok).toBe(false)
    expect(calls).toHaveLength(1)
  })

  test.each([
    ['a PIN with letters', { pin: '12a45678' }],
    ['a 5-digit PIN', { pin: '12345' }],
    ['a 13-digit PIN', { pin: '1234567890123' }],
    ['an empty name', { name: '' }],
    ['an end before the start', { endsAt: new Date('2026-12-09T00:00:00Z') }],
    ['an end equal to the start', { endsAt: REQUEST.startsAt }],
    ['an invalid date', { startsAt: new Date(Number.NaN) }],
  ])('refuses %s without calling SwitchBot', async (_label, change) => {
    const { impl } = fakeFetch()

    const result = await provider(impl).createCode(KEYPAD, {
      ...REQUEST,
      ...change,
    })

    expect(result).toEqual({
      ok: false,
      error: { kind: 'unknown', detail: 'switchbot code request invalid' },
    })
    expect(impl).not.toHaveBeenCalled()
  })

  test.each(['', '../devices', 'C1A2/commands', 'a b'])(
    'refuses the device id %j without calling SwitchBot',
    async (device) => {
      const { impl } = fakeFetch()

      expect(await provider(impl).createCode(device, REQUEST)).toEqual({
        ok: false,
        error: {
          kind: 'device_not_found',
          detail: 'switchbot device id invalid',
        },
      })
      expect(impl).not.toHaveBeenCalled()
    },
  )
})

describe('deleteCode', () => {
  test('POSTs deleteKey with the key id as an integer', async () => {
    const { impl, calls } = fakeFetch(json(fixture('command-accepted.json')))

    const result = await provider(impl).deleteCode(KEYPAD, '3')

    expect(result).toEqual({ ok: true, value: undefined })
    expect(calls[0]?.url).toBe(`${API}/v1.1/devices/${KEYPAD}/commands`)
    expect(calls[0]?.init.method).toBe('POST')
    expect(bodyOf(calls[0])).toEqual({
      commandType: 'command',
      command: 'deleteKey',
      parameter: { id: 3 },
    })
  })

  test('is never retried', async () => {
    const { impl, calls } = fakeFetch(new TypeError('fetch failed'), json('{}'))

    const result = await provider(impl).deleteCode(KEYPAD, '3')

    expect(result).toEqual({
      ok: false,
      error: { kind: 'network', detail: 'switchbot not reachable' },
    })
    expect(calls).toHaveLength(1)
  })

  test('maps a hub-offline reply', async () => {
    const { impl } = fakeFetch(json(fixture('error-171-hub-offline.json')))

    expect(await provider(impl).deleteCode(KEYPAD, '3')).toEqual({
      ok: false,
      error: { kind: 'hub_offline', detail: 'switchbot hub offline' },
    })
  })

  test.each(['', 'abc', '-1', '1.5', '99999999999999999999'])(
    'refuses the key id %j without calling SwitchBot',
    async (id) => {
      const { impl } = fakeFetch()

      expect(await provider(impl).deleteCode(KEYPAD, id)).toEqual({
        ok: false,
        error: { kind: 'unknown', detail: 'switchbot key id invalid' },
      })
      expect(impl).not.toHaveBeenCalled()
    },
  )
})

describe('getBattery', () => {
  test('reads battery from GET /v1.1/devices/{id}/status', async () => {
    const { impl, calls } = fakeFetch(json(fixture('status-lock.json')))

    const result = await provider(impl).getBattery(LOCK)

    expect(result).toEqual({ ok: true, value: 87 })
    expect(calls[0]?.url).toBe(`${API}/v1.1/devices/${LOCK}/status`)
  })

  test('is null when the device does not report a battery', async () => {
    const { impl } = fakeFetch(json(fixture('status-keypad.json')))

    expect(await provider(impl).getBattery(KEYPAD)).toEqual({
      ok: true,
      value: null,
    })
  })

  test.each([-1, 101, '87', null])(
    'is null for a battery value outside 0-100 (%j)',
    async (battery) => {
      const body = {
        statusCode: 100,
        body: { deviceId: LOCK, battery },
        message: 'success',
      }
      const { impl } = fakeFetch(json(JSON.stringify(body)))

      expect(await provider(impl).getBattery(LOCK)).toEqual({
        ok: true,
        value: null,
      })
    },
  )

  test('maps a device-not-found reply', async () => {
    const { impl } = fakeFetch(json(fixture('error-152-device-not-found.json')))

    expect(await provider(impl).getBattery(LOCK)).toEqual({
      ok: false,
      error: { kind: 'device_not_found', detail: 'switchbot device not found' },
    })
  })

  test('refuses an invalid device id without calling SwitchBot', async () => {
    const { impl } = fakeFetch()

    const result = await provider(impl).getBattery('../x')

    expect(result.ok).toBe(false)
    expect(impl).not.toHaveBeenCalled()
  })
})

describe('callCount', () => {
  test('starts at zero for today (UTC)', () => {
    const { impl } = fakeFetch()

    expect(provider(impl).callCount()).toEqual({ day: '2026-12-08', calls: 0 })
  })

  test('counts every HTTP attempt, retries included, failed or not', async () => {
    const { impl } = fakeFetch(
      json('{}', 503),
      json(fixture('devices-list.json')),
      json(fixture('error-171-hub-offline.json')),
      json(fixture('command-accepted.json')),
    )
    const sut = provider(impl)

    await sut.listCodes()
    await sut.createCode(KEYPAD, REQUEST)
    await sut.deleteCode(KEYPAD, '3')

    expect(sut.callCount()).toEqual({ day: '2026-12-08', calls: 4 })
  })

  test('does not count a request refused before it was sent', async () => {
    const { impl } = fakeFetch()
    const sut = provider(impl)

    await sut.createCode(KEYPAD, { ...REQUEST, pin: 'x' })

    expect(sut.callCount().calls).toBe(0)
  })

  test('starts again from zero on a new UTC day', async () => {
    let clock = Date.UTC(2026, 11, 8, 23, 59, 0)
    const { impl } = fakeFetch(
      json(fixture('devices-list.json')),
      json(fixture('devices-list.json')),
    )
    const sut = provider(impl, { now: () => clock })

    await sut.listCodes()
    clock = Date.UTC(2026, 11, 9, 0, 1, 0)
    await sut.listCodes()

    expect(sut.callCount()).toEqual({ day: '2026-12-09', calls: 1 })
  })

  test('exposes the documented daily limit', () => {
    expect(SWITCHBOT_DAILY_CALL_LIMIT).toBe(10_000)
  })
})

describe('redaction', () => {
  test('no token, secret, signature, PIN, request body or vendor text in any log line or error', async () => {
    const sign = createHmac('sha256', SECRET)
      .update(`${TOKEN}${String(NOW)}${NONCE}`)
      .digest('base64')
    const { impl, calls } = fakeFetch(
      json(fixture('devices-list.json')),
      json(fixture('error-171-hub-offline.json')),
      json(fixture('error-190-internal.json')),
      json(fixture('error-161-device-offline.json')),
      json('{"message":"Unauthorized"}', 401),
      new TypeError(`connect failed ${TOKEN}`),
    )
    const sut = provider(impl)

    const results = [
      await sut.listCodes(),
      await sut.createCode(KEYPAD, REQUEST),
      await sut.createCode(KEYPAD, REQUEST),
      await sut.deleteCode(KEYPAD, '3'),
      await sut.getBattery(LOCK),
      await sut.createCode(KEYPAD, REQUEST),
    ]

    const requestBodies = calls.map((call) => String(call.init.body))
    const errors = results.flatMap((result) =>
      result.ok ? [] : [JSON.stringify(result.error)],
    )
    const everything = [...logged, ...errors].join('\n')
    const forbidden = [
      TOKEN,
      SECRET,
      sign,
      NEW_PIN,
      LISTED_PIN,
      '90817263',
      'Hub Device is offline',
      'convertToStatus',
      'Unauthorized',
      ...requestBodies.filter((body) => body !== 'undefined'),
    ]
    expect(errors.length).toBeGreaterThan(0)
    expect(logged.length).toBeGreaterThan(0)
    for (const secret of forbidden) {
      expect(everything).not.toContain(secret)
    }
  })
})
