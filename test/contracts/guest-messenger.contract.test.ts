// The GuestMessenger contract (guest-messenger.contract.ts) run against the fake messenger and the Beds24 adapter. The
// adapter's HTTP is replayed from the Beds24 exchanges (test/fixtures/beds24); nothing reaches the network.
import {
  createBeds24GuestMessenger,
  createMemoryTokenStore,
} from '#/integrations/beds24'
import { createFakeGuestMessenger } from '#/integrations/fakes/guest-messenger'
import type { GuestMessengerErrorKind } from '#/modules/access'
import { beds24Exchanges as exchanges } from '../fixtures/beds24/exchanges'
import type { Beds24ExchangeName } from '../fixtures/beds24/exchanges'
import { createReplay } from '../support/replay-fetch'
import type { Reply, Route } from '../support/replay-fetch'
import { guestMessengerContract } from './guest-messenger.contract'
import type {
  GuestMessengerHarness,
  GuestMessengerSetup,
} from './guest-messenger.contract'

const ex = (name: Beds24ExchangeName): Reply => exchanges.get(name)
const MESSAGES = '/api/v2/bookings/messages'

const TOKEN_ROUTE: Route = {
  method: 'GET',
  path: '/api/v2/authentication/token',
  replies: [ex('auth-token')],
}

const sentTexts = (body: unknown): string[] =>
  Array.isArray(body)
    ? body.map((entry) => String((entry as { message?: unknown }).message))
    : []

function adapter(messageRoute: Route): GuestMessengerSetup {
  const replay = createReplay([TOKEN_ROUTE, messageRoute])
  const messenger = createBeds24GuestMessenger({
    refreshToken: 'R'.repeat(160),
    tokenStore: createMemoryTokenStore(),
    fetchImpl: replay.fetchImpl,
    sleep: () => Promise.resolve(),
    now: () => new Date('2026-12-08T10:00:00Z'),
    writesEnabled: true,
  })
  const posts = () =>
    replay.requests().filter((r) => r.url.pathname === MESSAGES)
  return {
    messenger,
    delivered: () => posts().flatMap((r) => sentTexts(r.body)),
    attempts: () => posts().length,
    problems: replay.problems,
  }
}

const FAILURE_REPLY: Record<GuestMessengerErrorKind, Reply> = {
  unauthorized: ex('http-401'),
  rate_limited: ex('http-429'),
  network: 'network_error',
  invalid_response: ex('message-unexpected'),
  rejected: ex('message-refused'),
  unknown: ex('http-500'),
}

const realHarness: GuestMessengerHarness = {
  healthy: () =>
    adapter({ method: 'POST', path: MESSAGES, replies: [ex('message-sent')] }),
  failing: (kind) =>
    adapter({
      method: 'POST',
      path: MESSAGES,
      verify: false,
      replies: [FAILURE_REPLY[kind]],
    }),
}

const fakeSetup = (
  prepare: (fake: ReturnType<typeof createFakeGuestMessenger>) => void = () =>
    undefined,
): GuestMessengerSetup => {
  const fake = createFakeGuestMessenger()
  prepare(fake)
  return {
    messenger: fake,
    delivered: () => fake.sent.map((m) => m.text),
    attempts: () => fake.attempts,
    problems: () => [],
  }
}

const fakeHarness: GuestMessengerHarness = {
  healthy: () => fakeSetup(),
  failing: (kind) =>
    fakeSetup((fake) => fake.failAlways({ kind, detail: `fake ${kind}` })),
}

guestMessengerContract('fake guest messenger', fakeHarness)
guestMessengerContract('Beds24 adapter on replayed replies', realHarness)
