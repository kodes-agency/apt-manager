// The SwitchBot exchanges the contract suites replay, written by hand from the Open API v1.1 docs (the JSON files next
// to this one). Each name is replaced by a recording once `pnpm record:switchbot` has run against the staging account
// (test/fixtures/switchbot/recorded/<name>.json, see test/support/exchange.ts). The request bodies below are what the
// adapter sends today, including the shapes marked `guessed:` in switchbot-provider.ts; a recording of the same name
// is what confirms or corrects them.
import { readFileSync } from 'node:fs'
import { exchangeLibrary } from '../../support/exchange'
import type { Exchange, HandwrittenExchange } from '../../support/exchange'

export const KEYPAD = 'C1A2B3C4D5E6'
export const LOCK = 'D0A1B2C3D4E5'

const json = (name: string): { statusCode: number; body: unknown } =>
  JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8')) as {
    statusCode: number
    body: unknown
  }

const ok = (name: string) => ({ status: 200, body: json(name) })
const failure = (status: number): HandwrittenExchange['response'] => ({
  status,
  body: { message: 'Handwritten stand-in: the real text is never read' },
})

const COMMANDS = `/v1.1/devices/${KEYPAD}/commands`

const handwritten = {
  'devices-list': {
    request: { method: 'GET', path: '/v1.1/devices' },
    response: ok('devices-list.json'),
  },
  'status-keypad': {
    request: { method: 'GET', path: `/v1.1/devices/${KEYPAD}/status` },
    response: ok('status-keypad.json'),
  },
  'status-lock': {
    request: { method: 'GET', path: `/v1.1/devices/${LOCK}/status` },
    response: ok('status-lock.json'),
  },
  'create-key': {
    request: {
      method: 'POST',
      path: COMMANDS,
      body: {
        commandType: 'command',
        command: 'createKey',
        parameter: {
          name: 'aptm-d-abc-1',
          type: 'timeLimit',
          password: '<redacted>',
          startTime: 1765180800,
          endTime: 1765440000,
        },
      },
    },
    response: ok('command-accepted.json'),
  },
  'delete-key': {
    request: {
      method: 'POST',
      path: COMMANDS,
      body: {
        commandType: 'command',
        command: 'deleteKey',
        parameter: { id: 3 },
      },
    },
    response: ok('command-accepted.json'),
  },
  'error-hub-offline': {
    request: { method: 'POST', path: COMMANDS },
    response: ok('error-171-hub-offline.json'),
  },
  'error-device-offline': {
    request: { method: 'POST', path: COMMANDS },
    response: ok('error-161-device-offline.json'),
  },
  'error-device-not-found': {
    request: { method: 'GET', path: '/v1.1/devices/NOSUCHDEVICE/status' },
    response: ok('error-152-device-not-found.json'),
  },
  'error-internal': {
    request: { method: 'POST', path: COMMANDS },
    response: ok('error-190-internal.json'),
  },
  'http-401': {
    request: { method: 'GET', path: '/v1.1/devices' },
    response: failure(401),
  },
  'http-429': {
    request: { method: 'GET', path: '/v1.1/devices' },
    response: failure(429),
  },
} satisfies Record<string, HandwrittenExchange>

export type SwitchBotExchangeName = keyof typeof handwritten

export const SWITCHBOT_EXCHANGE_NAMES = Object.keys(
  handwritten,
) as SwitchBotExchangeName[]

export const switchBotExchanges = exchangeLibrary<SwitchBotExchangeName>(
  'switchbot',
  handwritten,
)

/**
 * The handwritten key list, its own-code passwords encrypted with the fixture secret (README.md): the one exchange
 * that proves the adapter decrypts our PINs. It stays outside the library on purpose. A recording of `devices-list`
 * replaces the stand-in there, and its passwords are redacted, so it lists no PIN; this copy is never replaced.
 */
export const ENCRYPTED_KEY_LIST: Exchange = {
  meta: { source: 'handwritten', recordedAt: null },
  ...handwritten['devices-list'],
}
