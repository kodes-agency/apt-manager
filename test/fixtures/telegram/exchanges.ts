// The Telegram Bot API exchanges the notifier contract replays, written by hand from the Bot API docs (sendMessage).
// Replaced by recordings once `pnpm record:telegram` has run with the staging bot (see test/support/exchange.ts). The
// bot token sits in the request path, so recordings write it as `<redacted>`.
import { exchangeLibrary } from '../../support/exchange'
import type { HandwrittenExchange } from '../../support/exchange'

const PATH = '/bot<redacted>/sendMessage'
const reply = (status: number, body: unknown) => ({ status, body })

const handwritten = {
  'send-message': {
    request: {
      method: 'POST',
      path: PATH,
      body: {
        chat_id: '<redacted>',
        text: 'Title\n\nBody',
        disable_web_page_preview: true,
        reply_markup: {
          inline_keyboard: [
            [{ text: 'Open in admin', url: 'https://x.test/' }],
          ],
        },
      },
    },
    response: reply(200, {
      ok: true,
      result: { message_id: 1, date: 1765180800, text: 'Title\n\nBody' },
    }),
  },
  'send-message-plain': {
    request: {
      method: 'POST',
      path: PATH,
      body: {
        chat_id: '<redacted>',
        text: 'Title\n\nBody',
        disable_web_page_preview: true,
      },
    },
    response: reply(200, {
      ok: true,
      result: { message_id: 2, date: 1765180801, text: 'Title\n\nBody' },
    }),
  },
  'reply-not-ok': {
    request: { method: 'POST', path: PATH },
    response: reply(200, { ok: false }),
  },
  'http-400': {
    request: { method: 'POST', path: PATH },
    response: reply(400, {
      ok: false,
      error_code: 400,
      description: 'Bad Request',
    }),
  },
  'http-401': {
    request: { method: 'POST', path: PATH },
    response: reply(401, {
      ok: false,
      error_code: 401,
      description: 'Unauthorized',
    }),
  },
  'http-429': {
    request: { method: 'POST', path: PATH },
    response: reply(429, {
      ok: false,
      error_code: 429,
      description: 'Too Many Requests',
    }),
  },
  'http-500': {
    request: { method: 'POST', path: PATH },
    response: reply(500, {
      ok: false,
      error_code: 500,
      description: 'Internal Server Error',
    }),
  },
} satisfies Record<string, HandwrittenExchange>

export type TelegramExchangeName = keyof typeof handwritten

export const telegramExchanges = exchangeLibrary<TelegramExchangeName>(
  'telegram',
  handwritten,
)
