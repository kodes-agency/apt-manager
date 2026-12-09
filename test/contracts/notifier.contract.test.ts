// The Notifier contract (notifier.contract.ts) run against the fake notifier and the Telegram and Resend adapters. The
// adapters' HTTP is replayed from their exchanges (test/fixtures/telegram, test/fixtures/resend); nothing reaches the
// network.
import { createFakeNotifier } from '#/integrations/fakes/notifier'
import { createResendNotifier } from '#/integrations/resend'
import { createTelegramNotifier } from '#/integrations/telegram'
import type { NotifyChannel } from '#/modules/alerts'
import { resendExchanges } from '../fixtures/resend/exchanges'
import type { ResendExchangeName } from '../fixtures/resend/exchanges'
import { telegramExchanges } from '../fixtures/telegram/exchanges'
import type { TelegramExchangeName } from '../fixtures/telegram/exchanges'
import { createReplay } from '../support/replay-fetch'
import type { Replay, Reply, Route } from '../support/replay-fetch'
import { notifierContract } from './notifier.contract'
import type { NotifierHarness, NotifierSetup } from './notifier.contract'

type Kind = Parameters<NotifierHarness['failing']>[0]

const BOT_TOKEN = '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw_x'
const CHAT_ID = '-1001234567890'
const API_KEY = 're_fixture_not_a_real_key_0123456789'
const MAIL_ADDRESS = 'owner@example.test'

const bodyOf = (replay: Replay, path: string): Record<string, unknown>[] =>
  replay
    .requests()
    .filter((r) => r.url.pathname === path)
    .map((r) => r.body as Record<string, unknown>)

const hasButton = (body: unknown): boolean =>
  typeof body === 'object' && body !== null && 'reply_markup' in body

// --- Telegram ---------------------------------------------------------------------------------------------------

const tg = (name: TelegramExchangeName): Reply => telegramExchanges.get(name)
const TELEGRAM_PATH = `/bot${BOT_TOKEN}/sendMessage`

function telegramAdapter(routes: readonly Route[]): NotifierSetup {
  const replay = createReplay(routes)
  return {
    notifier: createTelegramNotifier({
      botToken: BOT_TOKEN,
      chatId: CHAT_ID,
      fetchImpl: replay.fetchImpl,
    }),
    delivered: () =>
      bodyOf(replay, TELEGRAM_PATH).map(
        (b) => String(b.text).split('\n\n')[0] ?? '',
      ),
    attempts: () => replay.requests().length,
    problems: replay.problems,
  }
}

const TELEGRAM_FAILURES: Record<Kind, Reply> = {
  network: 'network_error',
  rate_limited: tg('http-429'),
  unauthorized: tg('http-401'),
  rejected: tg('http-400'),
  unknown: tg('http-500'),
}

const telegramHarness: NotifierHarness = {
  channel: 'telegram',
  secrets: [BOT_TOKEN, CHAT_ID],
  healthy: () =>
    telegramAdapter([
      {
        method: 'POST',
        path: TELEGRAM_PATH,
        when: (_url, body) => hasButton(body),
        replies: [tg('send-message')],
      },
      {
        method: 'POST',
        path: TELEGRAM_PATH,
        when: (_url, body) => !hasButton(body),
        replies: [tg('send-message-plain')],
      },
    ]),
  failing: (kind) =>
    telegramAdapter([
      {
        method: 'POST',
        path: TELEGRAM_PATH,
        verify: false,
        replies: [TELEGRAM_FAILURES[kind]],
      },
    ]),
}

// --- Resend -----------------------------------------------------------------------------------------------------

const rs = (name: ResendExchangeName): Reply => resendExchanges.get(name)

function resendAdapter(routes: readonly Route[]): NotifierSetup {
  const replay = createReplay(routes)
  return {
    notifier: createResendNotifier({
      apiKey: API_KEY,
      from: 'alerts@example.test',
      to: MAIL_ADDRESS,
      fetchImpl: replay.fetchImpl,
      sleep: () => Promise.resolve(),
    }),
    delivered: () => bodyOf(replay, '/emails').map((b) => String(b.subject)),
    attempts: () => replay.requests().length,
    problems: replay.problems,
  }
}

const RESEND_FAILURES: Record<Kind, Reply> = {
  network: 'network_error',
  rate_limited: rs('http-429'),
  unauthorized: rs('http-401'),
  rejected: rs('http-422'),
  unknown: rs('http-500'),
}

const resendHarness: NotifierHarness = {
  channel: 'email',
  secrets: [API_KEY, MAIL_ADDRESS],
  healthy: () =>
    resendAdapter([
      { method: 'POST', path: '/emails', replies: [rs('send-email')] },
    ]),
  failing: (kind) =>
    resendAdapter([
      {
        method: 'POST',
        path: '/emails',
        verify: false,
        replies: [RESEND_FAILURES[kind]],
      },
    ]),
}

// --- The fake ---------------------------------------------------------------------------------------------------

const fakeHarness = (channel: NotifyChannel): NotifierHarness => {
  const setup = (
    prepare: (fake: ReturnType<typeof createFakeNotifier>) => void = () =>
      undefined,
  ): NotifierSetup => {
    const fake = createFakeNotifier(channel)
    prepare(fake)
    return {
      notifier: fake,
      delivered: () => fake.sent.map((m) => m.title),
      attempts: () => fake.attempts,
      problems: () => [],
    }
  }
  return {
    channel,
    secrets: [],
    healthy: () => setup(),
    failing: (kind) =>
      setup((fake) => fake.failAlways({ kind, detail: `fake ${kind}` })),
  }
}

notifierContract('fake notifier (telegram)', fakeHarness('telegram'))
notifierContract('fake notifier (email)', fakeHarness('email'))
notifierContract('Telegram adapter on replayed replies', telegramHarness)
notifierContract('Resend adapter on replayed replies', resendHarness)
