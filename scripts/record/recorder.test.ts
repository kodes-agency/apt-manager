// The recording pipeline end to end on a made-up network: the real SwitchBot adapter runs through the recording
// fetch, the capture is made into an exchange and redacted, and the result has the shape of the handwritten exchange
// the contract suites replay. No network and no file is touched.
import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import { createSwitchBotProvider } from '#/integrations/switchbot'
import { switchBotExchanges } from '../../test/fixtures/switchbot/exchanges'
import { shapeMatches } from '../../test/support/exchange'
import { createRecorder, toExchange } from './recorder'
import { findLeaks, redactExchange } from './redact'
import type { RedactionPlan } from './redact'

const TOKEN = 'live-token-0123456789abcdef0123'
const SECRET = '00112233445566778899aabbccddeeff'
const DEVICES = readFileSync(
  new URL('../../test/fixtures/switchbot/devices-list.json', import.meta.url),
  'utf8',
)

const network: typeof fetch = () =>
  Promise.resolve(
    new Response(DEVICES, {
      status: 200,
      headers: {
        'content-type': 'application/json',
        'x-ratelimit-remaining': '9990',
        'set-cookie': 'session=abc',
      },
    }),
  )

describe('the recording pipeline', () => {
  test('keeps what went over the wire without consuming the reply the adapter reads', async () => {
    const recorder = createRecorder(network)
    const provider = createSwitchBotProvider({
      token: TOKEN,
      secret: SECRET,
      fetchImpl: recorder.fetchImpl,
    })

    const listed = await provider.listCodes()

    expect(listed.ok).toBe(true)
    const call = recorder.captured().at(0)
    expect(call?.method).toBe('GET')
    expect(call?.url.pathname).toBe('/v1.1/devices')
    expect(call?.status).toBe(200)
    expect(call?.headers).toEqual({ 'x-ratelimit-remaining': '9990' })
  })

  test('the redacted exchange has the shape of the handwritten one and no secret', async () => {
    const recorder = createRecorder(network)
    await createSwitchBotProvider({
      token: TOKEN,
      secret: SECRET,
      fetchImpl: recorder.fetchImpl,
    }).listCodes()
    const captured = recorder.captured().at(0)
    if (captured === undefined) throw new Error('nothing captured')
    const plan: RedactionPlan = {
      secrets: [TOKEN, SECRET],
      ownCodePrefix: 'aptm-d-',
    }

    const exchange = redactExchange(
      toExchange(captured, {
        source: 'recorded',
        recordedAt: '2026-12-10T08:00:00Z',
      }),
      plan,
    )

    const handwritten = switchBotExchanges.get('devices-list')
    expect(
      shapeMatches(exchange.response.body, handwritten.response.body),
    ).toBe(true)
    expect(exchange.request).toEqual(handwritten.request)
    expect(JSON.stringify(exchange)).not.toContain('h3LKnP5x1Osn5ApCy6w3mg==')
    expect(findLeaks(exchange, plan)).toEqual([])
  })
})
