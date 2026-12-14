// The AccessProvider contract (access-provider.contract.ts) run against the fake keypad and the SwitchBot adapter.
// The adapter's HTTP is replayed from the SwitchBot exchanges (test/fixtures/switchbot); nothing reaches the network.
import { createFakeAccessProvider } from '#/integrations/fakes/access-provider'
import { createSwitchBotProvider } from '#/integrations/switchbot'
import type { ProviderErrorKind } from '#/modules/access'
import { describe, expect, test } from 'vitest'
import { createReplay } from '../support/replay-fetch'
import type { Reply, Route } from '../support/replay-fetch'
import {
  ENCRYPTED_KEY_LIST,
  KEYPAD,
  switchBotExchanges as exchanges,
} from '../fixtures/switchbot/exchanges'
import type { SwitchBotExchangeName } from '../fixtures/switchbot/exchanges'
import {
  OWN_CODE_PREFIX,
  accessProviderContract,
} from './access-provider.contract'
import type {
  AccessProviderHarness,
  AccessProviderSetup,
} from './access-provider.contract'

// Fake credentials: the recorded key list is encrypted with this secret (see test/fixtures/switchbot/README.md).
const TOKEN = 'fixture-token-not-real-0123456789'
const SECRET = '00112233445566778899aabbccddeeff'
const NOW = Date.UTC(2026, 11, 8, 10, 30, 0)

const ex = (name: SwitchBotExchangeName): Reply => exchanges.get(name)
const isCommand =
  (command: string): Route['when'] =>
  (_url, body) =>
    typeof body === 'object' &&
    body !== null &&
    (body as { command?: unknown }).command === command

function switchBotAdapter(routes: readonly Route[], ownCodePrefix?: string) {
  const replay = createReplay(routes)
  const provider = createSwitchBotProvider({
    token: TOKEN,
    secret: SECRET,
    fetchImpl: replay.fetchImpl,
    now: () => NOW,
    nonce: () => 'nonce',
    sleep: () => Promise.resolve(),
    ...(ownCodePrefix === undefined ? {} : { ownCodePrefix }),
  })
  return { provider, replay }
}

const HEALTHY_ROUTES: readonly Route[] = [
  { method: 'GET', path: '/v1.1/devices', replies: [ex('devices-list')] },
  {
    method: 'GET',
    path: `/v1.1/devices/${KEYPAD}/status`,
    replies: [ex('status-keypad')],
  },
  {
    method: 'POST',
    path: `/v1.1/devices/${KEYPAD}/commands`,
    when: isCommand('createKey'),
    replies: [ex('create-key')],
  },
  {
    method: 'POST',
    path: `/v1.1/devices/${KEYPAD}/commands`,
    when: isCommand('deleteKey'),
    replies: [ex('delete-key')],
  },
]

const FAILURE_REPLIES: Record<ProviderErrorKind, Reply> = {
  hub_offline: ex('error-hub-offline'),
  device_offline: ex('error-device-offline'),
  device_not_found: ex('error-device-not-found'),
  unauthorized: ex('http-401'),
  rate_limited: ex('http-429'),
  network: 'network_error',
  unknown: ex('error-internal'),
}

const realHarness: AccessProviderHarness = {
  withKeypad: () => {
    const { provider, replay } = switchBotAdapter(
      HEALTHY_ROUTES,
      OWN_CODE_PREFIX,
    )
    return Promise.resolve({
      provider,
      keypad: KEYPAD,
      problems: replay.problems,
    })
  },
  failing: (kind) => {
    const replies = [FAILURE_REPLIES[kind]]
    const { provider, replay } = switchBotAdapter([
      { method: 'GET', path: /.*/, verify: false, replies },
      { method: 'POST', path: /.*/, verify: false, replies },
    ])
    return Promise.resolve({
      provider,
      keypad: KEYPAD,
      problems: replay.problems,
    })
  },
}

/** The fake holds what the adapter reads from the same key list, so both sides start from one account. */
async function fakeKeypads() {
  const { provider } = switchBotAdapter(HEALTHY_ROUTES)
  const listed = await provider.listCodes()
  if (!listed.ok) throw new Error('the handwritten key list must be readable')
  return Object.fromEntries(listed.value)
}

const fakeHarness: AccessProviderHarness = {
  withKeypad: async (): Promise<AccessProviderSetup> => ({
    provider: createFakeAccessProvider({
      keypads: await fakeKeypads(),
      ownCodePrefix: OWN_CODE_PREFIX,
    }),
    keypad: KEYPAD,
    problems: () => [],
  }),
  failing: async (kind) => {
    const provider = createFakeAccessProvider({ keypads: await fakeKeypads() })
    provider.failAlways({ kind, detail: `fake ${kind}` })
    return { provider, keypad: KEYPAD, problems: () => [] }
  },
}

accessProviderContract('fake keypad', fakeHarness)
accessProviderContract('SwitchBot adapter on replayed replies', realHarness)

// The contract above allows a null PIN, because a recorded key list has its passwords redacted and lists none. This
// case keeps the adapter's real decryption under test whatever is recorded: it always replays the handwritten key
// list, encrypted with the fixture secret, which no recording replaces.
describe('SwitchBot adapter: PIN decryption', () => {
  test('decrypts the PIN of each of our codes, and lists none for a code under another key', async () => {
    const { provider, replay } = switchBotAdapter(
      [
        {
          method: 'GET',
          path: '/v1.1/devices',
          replies: [ENCRYPTED_KEY_LIST],
        },
      ],
      OWN_CODE_PREFIX,
    )

    const listed = await provider.listCodes()

    expect(listed.ok).toBe(true)
    if (!listed.ok) return
    const pins = (listed.value.get(KEYPAD) ?? []).map((c) => [c.name, c.pin])
    expect(pins).toEqual([
      ['aptm-d-abc-1', '48213597'],
      ['Cleaner', null],
      ['aptm-d-xyz-2', '90817263'],
    ])
    expect(ENCRYPTED_KEY_LIST.meta.source).toBe('handwritten')
    expect(replay.problems()).toEqual([])
  })
})
