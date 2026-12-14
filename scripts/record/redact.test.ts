import { describe, expect, test } from 'vitest'
import type { Exchange } from '../../test/support/exchange'
import { REDACTED, findLeaks, redactExchange } from './redact'
import type { RedactionPlan } from './redact'
import {
  SWITCHBOT_DEVICE_FIELDS,
  SWITCHBOT_KEY_FIELDS,
  switchBotPseudonyms,
} from './switchbot-fields'

const exchange = (
  request: Partial<Exchange['request']>,
  response: Exchange['response'],
): Exchange => ({
  meta: { source: 'recorded', recordedAt: '2026-12-10T08:00:00.000Z' },
  request: { method: 'GET', path: '/x', ...request },
  response,
})

const TOKEN = 'tok_live_0123456789abcdef'
const SECRET = 'sec_live_fedcba9876543210'

describe('redactExchange', () => {
  test('removes a literal secret from the path, the query, the body and the headers', () => {
    const plan: RedactionPlan = { secrets: [TOKEN, SECRET] }
    const raw = exchange(
      {
        path: `/bot${TOKEN}/sendMessage`,
        query: { note: [`has-${SECRET}`] },
        body: { text: `hello ${TOKEN}` },
      },
      { status: 200, headers: { 'x-echo': SECRET }, body: { echo: TOKEN } },
    )

    const safe = redactExchange(raw, plan)

    expect(JSON.stringify(safe)).not.toContain(TOKEN)
    expect(JSON.stringify(safe)).not.toContain(SECRET)
    expect(safe.request.path).toBe(`/bot${REDACTED}/sendMessage`)
    expect(findLeaks(safe, plan)).toEqual([])
  })

  test('blanks secret and personal keys but keeps the kind of each value', () => {
    const safe = redactExchange(
      exchange(
        {},
        {
          status: 200,
          body: {
            token: 'abc',
            password: 'xyz',
            iv: 'ff',
            firstName: 'Ivana',
            chat_id: '-100123',
            count: 3,
            result: { chat: { id: 5, first_name: 'Owner', type: 'private' } },
          },
        },
      ),
      { secrets: [] },
    )

    expect(safe.response.body).toEqual({
      token: REDACTED,
      password: REDACTED,
      iv: REDACTED,
      firstName: REDACTED,
      chat_id: REDACTED,
      count: 3,
      result: { chat: { id: 0, first_name: REDACTED, type: REDACTED } },
    })
  })

  test('replaces other key names in a key list, keeps ours, and swaps device ids for their fixture ids', () => {
    const plan: RedactionPlan = {
      secrets: [],
      ownCodePrefix: 'aptm-s-',
      pseudonyms: new Map([['REALDEVICE01', 'C1A2B3C4D5E6']]),
    }
    const safe = redactExchange(
      exchange(
        { path: '/v1.1/devices/REALDEVICE01/status' },
        {
          status: 200,
          body: {
            deviceList: [
              {
                deviceId: 'REALDEVICE01',
                deviceName: "Mum's flat keypad",
                keyList: [
                  { id: 3, name: 'aptm-s-ab12-1', password: 'p', iv: 'i' },
                  { id: 4, name: 'Cleaner Maria', password: 'p', iv: 'i' },
                ],
              },
            ],
          },
        },
      ),
      plan,
    )

    expect(safe.request.path).toBe('/v1.1/devices/C1A2B3C4D5E6/status')
    expect(safe.response.body).toEqual({
      deviceList: [
        {
          deviceId: 'C1A2B3C4D5E6',
          deviceName: REDACTED,
          keyList: [
            { id: 3, name: 'aptm-s-ab12-1', password: REDACTED, iv: REDACTED },
            { id: 4, name: 'Other code 1', password: REDACTED, iv: REDACTED },
          ],
        },
      ],
    })
    expect(findLeaks(safe, plan)).toEqual([])
  })

  test('with a device allowlist, keeps only the device and key fields the adapter reads, infrared remotes too', () => {
    const plan: RedactionPlan = {
      secrets: [],
      ownCodePrefix: 'aptm-s-',
      pseudonyms: new Map([
        ['REALDEVICE01', 'C1A2B3C4D5E6'],
        ['REALHUB00001', 'E0F1A2B3C4D5'],
        ['REALREMOTE01', 'CAFE00000001'],
      ]),
      deviceFields: SWITCHBOT_DEVICE_FIELDS,
      keyFields: SWITCHBOT_KEY_FIELDS,
    }
    const safe = redactExchange(
      exchange(
        { path: '/v1.1/devices' },
        {
          status: 200,
          body: {
            statusCode: 100,
            body: {
              deviceList: [
                {
                  deviceId: 'REALDEVICE01',
                  deviceName: "Mum's flat keypad",
                  deviceType: 'Keypad Touch',
                  hubDeviceId: 'REALHUB00001',
                  group: true,
                  groupName: 'Maria flat',
                  enableCloudService: true,
                  keyList: [
                    {
                      id: 3,
                      name: 'aptm-s-ab12-1',
                      type: 'timeLimit',
                      password: 'p',
                      iv: 'i',
                      status: 'normal',
                      createTime: 1765180800000,
                    },
                  ],
                },
              ],
              infraredRemoteList: [
                {
                  deviceId: 'REALREMOTE01',
                  remoteName: "Maria's room AC",
                  deviceName: "Maria's room AC",
                  remoteType: 'Air Conditioner',
                  hubDeviceId: 'REALHUB00001',
                },
              ],
            },
            message: 'success',
          },
        },
      ),
      plan,
    )

    expect(safe.response.body).toEqual({
      statusCode: 100,
      body: {
        deviceList: [
          {
            deviceId: 'C1A2B3C4D5E6',
            deviceType: 'Keypad Touch',
            hubDeviceId: 'E0F1A2B3C4D5',
            keyList: [
              {
                id: 3,
                name: 'aptm-s-ab12-1',
                password: REDACTED,
                iv: REDACTED,
                status: 'normal',
              },
            ],
          },
        ],
        infraredRemoteList: [
          { deviceId: 'CAFE00000001', hubDeviceId: 'E0F1A2B3C4D5' },
        ],
      },
      message: 'success',
    })
    expect(findLeaks(safe, plan)).toEqual([])
  })

  describe('a bookings page', () => {
    const plan: RedactionPlan = {
      secrets: [],
      bookingFields: new Set([
        'id',
        'status',
        'arrival',
        'departure',
        'apiReference',
        'infoItems',
        'code',
        'text',
      ]),
    }
    const raw = exchange(
      {},
      {
        status: 200,
        body: {
          success: true,
          data: [
            {
              id: 81000001,
              status: 'confirmed',
              arrival: '2027-01-10',
              departure: '2027-01-12',
              apiReference: 'HMABC12345',
              lang: 'bg',
              firstName: 'Ivana',
              price: 180,
              guestNote: 'allergic to cats',
              infoItems: [
                {
                  id: 1,
                  code: 'GUESTLINK',
                  text: `https://stay.example.com/s/${'Q'.repeat(43)}`,
                },
                {
                  id: 2,
                  code: 'CHECKIN_NOTE',
                  text: 'arrives with her mother',
                },
              ],
            },
          ],
        },
      },
    )

    test('keeps the fields the adapter reads and blanks every other one', () => {
      const safe = redactExchange(raw, plan)

      const booking = (
        safe.response.body as { data: Record<string, unknown>[] }
      ).data[0]
      expect(booking).toMatchObject({
        id: 81000001,
        status: 'confirmed',
        arrival: '2027-01-10',
        lang: REDACTED,
        firstName: REDACTED,
        price: 0,
        guestNote: REDACTED,
        apiReference: 'XXXXX00000',
      })
    })

    test('masks the guest link token and blanks another info item text', () => {
      const safe = redactExchange(raw, plan)

      const items = (
        safe.response.body as {
          data: { infoItems: Record<string, unknown>[] }[]
        }
      ).data.at(0)?.infoItems
      expect(items?.at(0)?.text).toBe(
        `https://stay.example.com/s/${'A'.repeat(43)}`,
      )
      expect(items?.at(1)?.text).toBe(REDACTED)
      expect(JSON.stringify(safe)).not.toContain('QQQQ')
      expect(findLeaks(safe, plan)).toEqual([])
    })
  })

  test('replaces an email address that sits in free text', () => {
    const safe = redactExchange(
      exchange(
        {},
        { status: 200, body: { message: 'sent to owner@real.example' } },
      ),
      { secrets: [] },
    )

    expect(JSON.stringify(safe)).not.toContain('owner@real.example')
  })
})

describe('findLeaks', () => {
  test('names what is still there, never the value', () => {
    const plan: RedactionPlan = { secrets: [TOKEN] }
    const dirty = exchange(
      {},
      {
        status: 200,
        body: { a: TOKEN, b: 'who@real.example', c: 'Bearer abcdefghijkl' },
      },
    )

    expect(findLeaks(dirty, plan)).toEqual([
      'a configured secret',
      'an email address',
      'a bearer token',
    ])
  })

  test('ignores a secret too short to be one', () => {
    expect(
      findLeaks(exchange({}, { status: 200, body: { a: 'abc' } }), {
        secrets: ['abc'],
      }),
    ).toEqual([])
  })
})

describe('switchBotPseudonyms', () => {
  test('replaces every device, lock, hub and remote id, the first keypad and its lock and hub with the fixture ids', () => {
    const body = {
      deviceList: [
        {
          deviceId: 'KEYPAD000001',
          hubDeviceId: 'HUB000000001',
          lockDeviceId: 'LOCK00000001',
        },
        {
          deviceId: 'KEYPAD000002',
          hubDeviceId: 'HUB000000001',
          lockDeviceId: 'LOCK00000002',
        },
        { deviceId: 'HUB000000001', hubDeviceId: '000000000000' },
      ],
      infraredRemoteList: [
        { deviceId: 'REMOTE000001', hubDeviceId: 'HUB000000002' },
      ],
    }

    const map = switchBotPseudonyms(body, 'KEYPAD000001')

    expect(Object.fromEntries(map)).toEqual({
      KEYPAD000001: 'C1A2B3C4D5E6',
      LOCK00000001: 'D0A1B2C3D4E5',
      HUB000000001: 'E0F1A2B3C4D5',
      KEYPAD000002: 'CAFE00000001',
      LOCK00000002: 'CAFE00000002',
      REMOTE000001: 'CAFE00000003',
      HUB000000002: 'CAFE00000004',
    })
  })

  test('reads nothing from a body it does not know', () => {
    expect(switchBotPseudonyms(null, 'KEYPAD000001').size).toBe(1)
  })
})
