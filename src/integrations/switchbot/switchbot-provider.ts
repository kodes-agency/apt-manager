// SwitchBot Open API v1.1 adapter for the AccessProvider port (architecture sections 5 and 7.3; research
// docs/research/esti-switchbot.md part 2). Keypad commands are asynchronous at SwitchBot: a 100 reply means "sent",
// and only the key list from GET /v1.1/devices confirms a code. No webhooks are used (decision 39).
//
// Every HTTP attempt is signed afresh (new t and nonce) inside a wrapped fetch, so a retried GET never reuses a nonce
// and the credentials never pass through `requestJson`, which logs host, path and status only. createKey and deleteKey
// are never retried: neither is idempotent, and a lost reply is settled by the next key list read.
import { randomUUID } from 'node:crypto'
import type {
  AccessProvider,
  DeviceId,
  ProviderCode,
  ProviderCodeRequest,
  ProviderError,
} from '#/modules/access'
import { DEFAULT_RETRIES, requestJson } from '#/platform/http'
import { logInfo } from '#/platform/log'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { createCallCounter } from './call-counter'
import type { CallCounter, SwitchBotCallCount } from './call-counter'
import { decryptKeyPassword } from './key-password'
import {
  STATUS_SUCCESS,
  UNREADABLE_REPLY,
  deviceListBodySchema,
  envelopeSchema,
  fromHttpFailure,
  fromStatusCode,
  readDevices,
  statusBodySchema,
} from './replies'
import type { ListedDevice, ListedKey } from './replies'
import { signedHeaders } from './signing'

export { SWITCHBOT_DAILY_CALL_LIMIT } from './call-counter'
export type { SwitchBotCallCount } from './call-counter'

export interface SwitchBotConfig {
  readonly token: string
  readonly secret: string
  readonly fetchImpl?: typeof fetch
  /** Milliseconds since the epoch; used for the `t` header and the call counter's day. */
  readonly now?: () => number
  /** Nonce per request; a random UUID by default. */
  readonly nonce?: () => string
  /** Wait between GET retries (tests pass an instant one). */
  readonly sleep?: (ms: number) => Promise<void>
  /**
   * The prefix of the code names this app creates (ACCESS_CODE_PREFIX). With it, only those codes have their PIN
   * decrypted: the owner's own codes (cleaner, family) come back with `pin: null`. Left out: every PIN is decrypted.
   */
  readonly ownCodePrefix?: string
}

export interface SwitchBotProvider extends AccessProvider {
  /** Calls this adapter made today (UTC, in memory) for the flow to store; resets at UTC midnight. */
  readonly callCount: () => SwitchBotCallCount
}

const API_ORIGIN = 'https://api.switch-bot.com'
const SERVICE = 'switchbot'
const TIMEOUT_MS = 10_000
const JSON_CONTENT_TYPE = 'application/json; charset=utf8'
// guessed: the deviceList `deviceType` strings of devices that hold passcodes. The docs show "Keypad Touch"; the
// others follow the per-device docs' titles. A device with a keyList counts as a keypad anyway.
const KEYPAD_TYPES: ReadonlySet<string> = new Set([
  'Keypad',
  'Keypad Touch',
  'Keypad Vision',
  'Keypad Vision Pro',
  'Lock Vision',
  'Lock Vision Pro',
])
// Our own sanity checks before a request goes out (not vendor limits, except the PIN length from the keypad docs).
const DEVICE_ID = /^[A-Za-z0-9-]{1,64}$/
const KEY_ID = /^[0-9]{1,9}$/
const PIN = /^[0-9]{6,12}$/
const MAX_NAME_LENGTH = 64
const MS_PER_SECOND = 1_000

type Method = 'GET' | 'POST'

const failWith = (
  kind: ProviderError['kind'],
  detail: string,
): Result<never, ProviderError> => err({ kind, detail })

const INVALID_DEVICE = failWith(
  'device_not_found',
  'switchbot device id invalid',
)

interface Client {
  readonly call: (
    method: Method,
    path: string,
    payload?: Readonly<Record<string, unknown>>,
  ) => Promise<Result<unknown, ProviderError>>
  readonly counter: CallCounter
}

/** Counts the attempt and adds fresh signature headers just before the network call. */
function signingFetch(
  config: SwitchBotConfig,
  counter: CallCounter,
): typeof fetch {
  const base = config.fetchImpl ?? fetch
  const now = config.now ?? Date.now
  const nonce = config.nonce ?? randomUUID
  return (input, init) => {
    counter.record()
    const headers = new Headers(init?.headers)
    const signed = signedHeaders({
      token: config.token,
      secret: config.secret,
      t: now(),
      nonce: nonce(),
    })
    for (const [name, value] of Object.entries(signed)) headers.set(name, value)
    return base(input, { ...init, headers })
  }
}

function createClient(config: SwitchBotConfig): Client {
  const counter = createCallCounter(config.now ?? Date.now)
  const fetchImpl = signingFetch(config, counter)
  const call: Client['call'] = async (method, path, payload) => {
    const result = await requestJson(
      new URL(path, API_ORIGIN),
      payload === undefined
        ? { method }
        : {
            method,
            headers: { 'content-type': JSON_CONTENT_TYPE },
            body: JSON.stringify(payload),
          },
      {
        service: SERVICE,
        fetchImpl,
        timeoutMs: TIMEOUT_MS,
        retries: method === 'GET' ? DEFAULT_RETRIES : 0,
        ...(config.sleep === undefined ? {} : { sleep: config.sleep }),
      },
    )
    if (!result.ok) return err(fromHttpFailure(result.error))
    const envelope = envelopeSchema.safeParse(result.value.body)
    if (!envelope.success) return err(UNREADABLE_REPLY)
    if (envelope.data.statusCode !== STATUS_SUCCESS) {
      return err(fromStatusCode(envelope.data.statusCode))
    }
    return ok(envelope.data.body)
  }
  return { call, counter }
}

function toProviderCode(key: ListedKey, config: SwitchBotConfig): ProviderCode {
  const isOurs =
    config.ownCodePrefix === undefined ||
    key.name.startsWith(config.ownCodePrefix)
  const pin =
    isOurs && typeof key.password === 'string' && typeof key.iv === 'string'
      ? decryptKeyPassword(key.password, key.iv, config.secret)
      : null
  return { id: String(key.id), name: key.name, status: key.status, pin }
}

const isKeypad = (device: ListedDevice): boolean =>
  Array.isArray(device.keyList) ||
  (typeof device.deviceType === 'string' && KEYPAD_TYPES.has(device.deviceType))

/**
 * The codes of every keypad whose reply carries a key list. A keypad of a known type with no `keyList` (a bad or
 * partial read) is left out: the key list of that keypad is unknown, not empty, so the reconciler moves no grant of it
 * (`device_missing` is raised instead) rather than treat every code as gone. `keyList: []` is a keypad with no codes.
 */
function keypadCodes(
  devices: readonly ListedDevice[],
  config: SwitchBotConfig,
): ReadonlyMap<DeviceId, readonly ProviderCode[]> {
  const keypads = devices.filter(isKeypad)
  const entries = keypads.flatMap(
    (device): Array<[DeviceId, readonly ProviderCode[]]> =>
      Array.isArray(device.keyList)
        ? [
            [
              device.deviceId,
              device.keyList.map((key) => toProviderCode(key, config)),
            ],
          ]
        : [],
  )
  const withoutList = keypads.length - entries.length
  if (withoutList > 0) {
    logInfo('switchbot_keypad_no_key_list', { keypads: withoutList })
  }
  return new Map(entries)
}

function logKeyList(
  codes: ReadonlyMap<DeviceId, readonly ProviderCode[]>,
): void {
  const all = [...codes.values()].flat()
  logInfo('switchbot_key_list', {
    keypads: codes.size,
    codes: all.length,
    pinsNotDecrypted: all.filter((code) => code.pin === null).length,
  })
}

function commandPath(device: DeviceId): string {
  return `/v1.1/devices/${device}/commands`
}

function isValidRequest(code: ProviderCodeRequest): boolean {
  const start = code.startsAt.getTime()
  const end = code.endsAt.getTime()
  return (
    PIN.test(code.pin) &&
    code.name.length > 0 &&
    code.name.length <= MAX_NAME_LENGTH &&
    Number.isFinite(start) &&
    Number.isFinite(end) &&
    end > start
  )
}

/** createKey wants 10-digit Unix seconds for startTime and endTime (keypad docs, "createKey" parameters). */
const unixSeconds = (date: Date): number =>
  Math.floor(date.getTime() / MS_PER_SECOND)

function createKeyCommand(
  code: ProviderCodeRequest,
): Readonly<Record<string, unknown>> {
  return {
    commandType: 'command',
    command: 'createKey',
    parameter: {
      name: code.name,
      type: 'timeLimit',
      password: code.pin,
      startTime: unixSeconds(code.startsAt),
      endTime: unixSeconds(code.endsAt),
    },
  }
}

// guessed: the id is sent as an integer. The docs say Integer in the command table and String in the parameter
// table; keyList ids are Integer, and the issue tracker shows integers working (#466).
function deleteKeyCommand(
  providerCodeId: string,
): Readonly<Record<string, unknown>> {
  return {
    commandType: 'command',
    command: 'deleteKey',
    parameter: { id: Number(providerCodeId) },
  }
}

function batteryOf(body: unknown): number | null {
  const parsed = statusBodySchema.safeParse(body)
  if (!parsed.success) return null
  const { battery } = parsed.data
  const isPercent =
    typeof battery === 'number' &&
    Number.isFinite(battery) &&
    battery >= 0 &&
    battery <= 100
  return isPercent ? battery : null
}

export function createSwitchBotProvider(
  config: SwitchBotConfig,
): SwitchBotProvider {
  const { call, counter } = createClient(config)
  const ignoreBody = (
    result: Result<unknown, ProviderError>,
  ): Result<void, ProviderError> => (result.ok ? ok(undefined) : result)

  return {
    callCount: () => counter.current(),
    listCodes: async () => {
      const result = await call('GET', '/v1.1/devices')
      if (!result.ok) return result
      const body = deviceListBodySchema.safeParse(result.value)
      if (!body.success) {
        return failWith('unknown', 'switchbot device list not readable')
      }
      const read = readDevices(body.data.deviceList)
      if (read.skippedDevices + read.skippedKeys > 0) {
        logInfo('switchbot_key_skipped', {
          skippedKeys: read.skippedKeys,
          skippedDevices: read.skippedDevices,
        })
      }
      const codes = keypadCodes(read.devices, config)
      logKeyList(codes)
      return ok(codes)
    },
    createCode: async (device, code) => {
      if (!DEVICE_ID.test(device)) return INVALID_DEVICE
      if (!isValidRequest(code)) {
        return failWith('unknown', 'switchbot code request invalid')
      }
      return ignoreBody(
        await call('POST', commandPath(device), createKeyCommand(code)),
      )
    },
    deleteCode: async (device, providerCodeId) => {
      if (!DEVICE_ID.test(device)) return INVALID_DEVICE
      if (!KEY_ID.test(providerCodeId)) {
        return failWith('unknown', 'switchbot key id invalid')
      }
      return ignoreBody(
        await call(
          'POST',
          commandPath(device),
          deleteKeyCommand(providerCodeId),
        ),
      )
    },
    getBattery: async (device) => {
      if (!DEVICE_ID.test(device)) return INVALID_DEVICE
      const result = await call('GET', `/v1.1/devices/${device}/status`)
      return result.ok ? ok(batteryOf(result.value)) : result
    },
  }
}
