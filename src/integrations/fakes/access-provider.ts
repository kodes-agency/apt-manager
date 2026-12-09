// In-memory AccessProvider for flow tests: keypads with key lists, created codes that land at once or after N list
// calls (SwitchBot is asynchronous), deletes that report success and keep the code, and scripted failures (hub
// offline, missing device, PIN mismatch). Records every call. Not for production wiring. State is replaced, never
// changed in place, so a list a test already holds never changes under it.
import type {
  AccessProvider,
  DeviceId,
  ProviderCode,
  ProviderCodeRequest,
  ProviderError,
} from '#/modules/access'
import {
  isValidCodeRequest,
  isValidDeviceId,
  isValidKeyId,
} from '#/integrations/switchbot'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'

export type FakeAccessMethod = keyof AccessProvider

export type FakeAccessCall =
  | { readonly method: 'listCodes' }
  | {
      readonly method: 'createCode'
      readonly device: DeviceId
      readonly request: ProviderCodeRequest
    }
  | {
      readonly method: 'deleteCode'
      readonly device: DeviceId
      readonly providerCodeId: string
    }
  | { readonly method: 'getBattery'; readonly device: DeviceId }

export interface FakeAccessProviderOptions {
  readonly keypads?: Readonly<Record<DeviceId, readonly ProviderCode[]>>
  /** List calls a created code stays missing from (0: it shows on the next list). */
  readonly landAfterLists?: number
  /** deleteCode reports success but the code stays listed (decision 66). */
  readonly deletesStick?: boolean
  /** Battery per device (locks too); a keypad without an entry reports null. */
  readonly batteries?: Readonly<Record<DeviceId, number | null>>
  /**
   * Like the adapter's `ownCodePrefix`: only codes whose name starts with it list their PIN, the others (the cleaner's,
   * the family's) list `pin: null`. Left out: every PIN is listed.
   */
  readonly ownCodePrefix?: string
}

export interface FakeAccessProvider extends AccessProvider {
  readonly calls: readonly FakeAccessCall[]
  readonly failNext: (method: FakeAccessMethod, error: ProviderError) => void
  readonly failAlways: (error: ProviderError) => void
  readonly succeedAgain: () => void
  /** The next createCode is accepted, but its code never lands. */
  readonly dropNextCreate: () => void
  /** The keypad lists this code with another PIN, or null when the PIN cannot be decrypted. */
  readonly setPin: (device: DeviceId, name: string, pin: string | null) => void
  readonly expireCode: (device: DeviceId, name: string) => void
  /** The keypad is no longer in the device list (unpaired, removed from the account). */
  readonly removeKeypad: (device: DeviceId) => void
}

export const FAKE_PROVIDER_ERRORS = {
  hubOffline: { kind: 'hub_offline', detail: 'fake hub offline' },
  deviceOffline: { kind: 'device_offline', detail: 'fake device offline' },
  deviceNotFound: { kind: 'device_not_found', detail: 'fake device not found' },
  unauthorized: { kind: 'unauthorized', detail: 'fake unauthorized' },
  rateLimited: { kind: 'rate_limited', detail: 'fake rate limit' },
  network: { kind: 'network', detail: 'fake network down' },
} as const satisfies Readonly<Record<string, ProviderError>>

interface Pending {
  readonly device: DeviceId
  readonly code: ProviderCode
  readonly listsLeft: number
}

type Keypads = ReadonlyMap<DeviceId, readonly ProviderCode[]>

const notFound = (): Result<never, ProviderError> =>
  err(FAKE_PROVIDER_ERRORS.deviceNotFound)

// What the adapter answers before it makes a call: a malformed device id looks like a missing device, anything else
// it refuses to send (a PIN of the wrong length, a name over the limit, a window that ends before it starts) is `unknown`.
const INVALID_DEVICE = FAKE_PROVIDER_ERRORS.deviceNotFound
const INVALID_REQUEST: ProviderError = {
  kind: 'unknown',
  detail: 'fake code request invalid',
}
const INVALID_KEY_ID: ProviderError = {
  kind: 'unknown',
  detail: 'fake key id invalid',
}

function firstFreeId(keypads: Keypads): number {
  const ids = [...keypads.values()].flat().map((code) => Number(code.id))
  return Math.max(0, ...ids.filter(Number.isFinite)) + 1
}

function landDue(keypads: Keypads, pending: readonly Pending[]): Keypads {
  return new Map(
    [...keypads].map(([device, codes]) => [
      device,
      [
        ...codes,
        ...pending
          .filter((item) => item.device === device && item.listsLeft <= 0)
          .map((item) => item.code),
      ],
    ]),
  )
}

function changeCode(
  keypads: Keypads,
  device: DeviceId,
  name: string,
  change: (code: ProviderCode) => ProviderCode,
): Keypads {
  const codes = keypads.get(device)
  if (codes === undefined) return keypads
  const changed = codes.map((code) =>
    code.name === name ? change(code) : code,
  )
  return new Map([...keypads, [device, changed]])
}

interface FakeState {
  readonly keypads: Keypads
  readonly pending: readonly Pending[]
  readonly nextId: number
  readonly calls: readonly FakeAccessCall[]
  readonly queued: ReadonlyArray<{
    readonly method: FakeAccessMethod
    readonly error: ProviderError
  }>
  readonly always: ProviderError | null
  readonly dropNext: boolean
}

interface Step<T> {
  readonly state: FakeState
  readonly result: Result<T, ProviderError>
}

/** Records the call and takes the scripted failure for it, if any. */
function begin(
  state: FakeState,
  call: FakeAccessCall,
): { readonly state: FakeState; readonly failure: ProviderError | null } {
  const recorded = { ...state, calls: [...state.calls, call] }
  const index = state.queued.findIndex((item) => item.method === call.method)
  const scripted = state.queued.find((_, at) => at === index)
  if (scripted === undefined) return { state: recorded, failure: state.always }
  const queued = state.queued.filter((_, at) => at !== index)
  return { state: { ...recorded, queued }, failure: scripted.error }
}

/** What a list call shows: every PIN, or only those of codes with our prefix. */
function listedKeypads(keypads: Keypads, ownCodePrefix: string | undefined) {
  if (ownCodePrefix === undefined) return keypads
  return new Map(
    [...keypads].map(([device, codes]) => [
      device,
      codes.map((code) =>
        code.name.startsWith(ownCodePrefix) ? code : { ...code, pin: null },
      ),
    ]),
  )
}

function listStep(
  state: FakeState,
  ownCodePrefix: string | undefined,
): Step<Keypads> {
  const keypads = landDue(state.keypads, state.pending)
  const pending = state.pending
    .filter((item) => item.listsLeft > 0 && keypads.has(item.device))
    .map((item) => ({ ...item, listsLeft: item.listsLeft - 1 }))
  return {
    state: { ...state, keypads, pending },
    result: ok(listedKeypads(keypads, ownCodePrefix)),
  }
}

function createStep(
  state: FakeState,
  device: DeviceId,
  request: ProviderCodeRequest,
  landAfterLists: number,
): Step<void> {
  if (!isValidDeviceId(device)) return { state, result: err(INVALID_DEVICE) }
  if (!isValidCodeRequest(request)) {
    return { state, result: err(INVALID_REQUEST) }
  }
  if (!state.keypads.has(device)) return { state, result: notFound() }
  if (state.dropNext) {
    return { state: { ...state, dropNext: false }, result: ok(undefined) }
  }
  const code: ProviderCode = {
    id: String(state.nextId),
    name: request.name,
    status: 'normal',
    pin: request.pin,
  }
  const pending = [
    ...state.pending,
    { device, code, listsLeft: landAfterLists },
  ]
  return {
    state: { ...state, pending, nextId: state.nextId + 1 },
    result: ok(undefined),
  }
}

function deleteStep(
  state: FakeState,
  device: DeviceId,
  providerCodeId: string,
  deletesStick: boolean,
): Step<void> {
  if (!isValidDeviceId(device)) return { state, result: err(INVALID_DEVICE) }
  if (!isValidKeyId(providerCodeId)) {
    return { state, result: err(INVALID_KEY_ID) }
  }
  const codes = state.keypads.get(device)
  if (codes === undefined) return { state, result: notFound() }
  if (deletesStick) return { state, result: ok(undefined) }
  const kept = codes.filter((code) => code.id !== providerCodeId)
  const keypads = new Map([...state.keypads, [device, kept]])
  return { state: { ...state, keypads }, result: ok(undefined) }
}

function setPinIn(
  state: FakeState,
  device: DeviceId,
  name: string,
  pin: string | null,
): FakeState {
  const keypads = changeCode(state.keypads, device, name, (code) => ({
    ...code,
    pin,
  }))
  const pending = state.pending.map((item) =>
    item.device === device && item.code.name === name
      ? { ...item, code: { ...item.code, pin } }
      : item,
  )
  return { ...state, keypads, pending }
}

type Update = (change: (current: FakeState) => FakeState) => void

type ScriptControls = Omit<FakeAccessProvider, FakeAccessMethod | 'calls'>

function scriptControls(update: Update): ScriptControls {
  return {
    failNext: (method, error) => {
      update((now) => ({ ...now, queued: [...now.queued, { method, error }] }))
    },
    failAlways: (error) => update((now) => ({ ...now, always: error })),
    succeedAgain: () => update((now) => ({ ...now, always: null })),
    dropNextCreate: () => update((now) => ({ ...now, dropNext: true })),
    setPin: (device, name, pin) =>
      update((now) => setPinIn(now, device, name, pin)),
    expireCode: (device, name) =>
      update((now) => ({
        ...now,
        keypads: changeCode(now.keypads, device, name, (code) => ({
          ...code,
          status: 'expired',
        })),
      })),
    removeKeypad: (device) =>
      update((now) => ({
        ...now,
        keypads: new Map([...now.keypads].filter(([id]) => id !== device)),
      })),
  }
}

function batteryStep(
  state: FakeState,
  batteries: ReadonlyMap<DeviceId, number | null>,
  device: DeviceId,
): Step<number | null> {
  if (!isValidDeviceId(device)) return { state, result: err(INVALID_DEVICE) }
  const battery = batteries.get(device)
  if (battery !== undefined) return { state, result: ok(battery) }
  return { state, result: state.keypads.has(device) ? ok(null) : notFound() }
}

function initialState(keypads: Keypads): FakeState {
  return {
    keypads,
    pending: [],
    nextId: firstFreeId(keypads),
    calls: [],
    queued: [],
    always: null,
    dropNext: false,
  }
}

export function createFakeAccessProvider(
  options: FakeAccessProviderOptions = {},
): FakeAccessProvider {
  const batteries = new Map(Object.entries(options.batteries ?? {}))
  let state = initialState(new Map(Object.entries(options.keypads ?? {})))
  function run<T>(
    call: FakeAccessCall,
    step: (current: FakeState) => Step<T>,
  ): Promise<Result<T, ProviderError>> {
    const started = begin(state, call)
    state = started.state
    if (started.failure !== null) return Promise.resolve(err(started.failure))
    const done = step(state)
    state = done.state
    return Promise.resolve(done.result)
  }

  return {
    get calls() {
      return state.calls
    },
    listCodes: () =>
      run({ method: 'listCodes' }, (now) =>
        listStep(now, options.ownCodePrefix),
      ),
    createCode: (device, request) =>
      run({ method: 'createCode', device, request }, (now) =>
        createStep(now, device, request, options.landAfterLists ?? 0),
      ),
    deleteCode: (device, providerCodeId) =>
      run({ method: 'deleteCode', device, providerCodeId }, (now) =>
        deleteStep(now, device, providerCodeId, options.deletesStick === true),
      ),
    getBattery: (device) =>
      run({ method: 'getBattery', device }, (now) =>
        batteryStep(now, batteries, device),
      ),
    ...scriptControls((change) => {
      state = change(state)
    }),
  }
}
