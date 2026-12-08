// Telegram Notifier for urgent alerts (architecture sections 5 and 7.5). Plain text only: no parse_mode, so nothing in an
// alert can be read as markup. The owner acknowledges in the admin app; the message only carries a URL button that
// opens it (no callback buttons, no webhook).
//
// The Bot API puts the token in the URL path, and `requestJson` logs the path. So the request is made for a redacted
// URL and `fetchImpl` is wrapped to swap in the real one just before the network call; the token never reaches a log.
//
// No retries here: sendMessage is not idempotent (a retry after a lost reply posts the alert twice) and the alert flow
// already retries each channel on its own (7.5), so waiting inside the call would only hold the job up.
import { z } from 'zod'
import type { Notifier, NotifyError, NotifyMessage } from '#/modules/alerts'
import { requestJson } from '#/platform/http'
import type { HttpFailure } from '#/platform/http'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'

export interface TelegramConfig {
  readonly botToken: string
  readonly chatId: string
  readonly fetchImpl?: typeof fetch
}

const API_ORIGIN = 'https://api.telegram.org'
const REDACTED_PATH = '/bot-redacted/sendMessage'
const BOT_TOKEN_FORMAT = /^[0-9]{1,12}:[A-Za-z0-9_-]{10,64}$/
const MAX_TEXT_UNITS = 4096
const BUTTON_LABEL = 'Open in admin'
const TIMEOUT_MS = 10_000

const replySchema = z.object({ ok: z.boolean() })

const fail = (kind: NotifyError['kind'], detail: string) =>
  err<NotifyError>({ kind, detail })

function toNotifyError(failure: HttpFailure): NotifyError {
  if (failure.kind === 'timeout' || failure.kind === 'network') {
    return { kind: 'network', detail: 'telegram not reachable' }
  }
  if (failure.kind === 'bad_body') {
    return { kind: 'unknown', detail: 'telegram reply not readable' }
  }
  const { status } = failure
  // Telegram answers 404 for a token that does not exist.
  if (status === 401 || status === 403 || status === 404) {
    return { kind: 'unauthorized', detail: 'telegram refused the bot token' }
  }
  if (status === 429) {
    return { kind: 'rate_limited', detail: 'telegram rate limit' }
  }
  if (status >= 400 && status < 500) {
    return { kind: 'rejected', detail: 'telegram rejected the message' }
  }
  return { kind: 'unknown', detail: 'telegram server error' }
}

const HIGH_SURROGATE_FIRST = 0xd800
const HIGH_SURROGATE_LAST = 0xdbff

/** Cuts at the limit counted in UTF-16 units, and never leaves half of a surrogate pair at the end. */
function limitText(text: string): string {
  if (text.length <= MAX_TEXT_UNITS) return text
  const lastUnit = text.charCodeAt(MAX_TEXT_UNITS - 1)
  const splitsPair =
    lastUnit >= HIGH_SURROGATE_FIRST && lastUnit <= HIGH_SURROGATE_LAST
  return text.slice(0, splitsPair ? MAX_TEXT_UNITS - 1 : MAX_TEXT_UNITS)
}

function requestBody(
  chatId: string,
  message: NotifyMessage,
): Readonly<Record<string, unknown>> {
  const base = {
    chat_id: chatId,
    text: limitText(`${message.title}\n\n${message.text}`),
    disable_web_page_preview: true,
  }
  if (message.adminUrl === undefined) return base
  return {
    ...base,
    reply_markup: {
      inline_keyboard: [[{ text: BUTTON_LABEL, url: message.adminUrl }]],
    },
  }
}

/** Sends to the real URL while `requestJson` only ever sees (and logs) the redacted one. */
function withRealUrl(realUrl: URL, fetchImpl: typeof fetch): typeof fetch {
  return (_redacted, init) => fetchImpl(realUrl, init)
}

export function createTelegramNotifier(config: TelegramConfig): Notifier {
  return {
    channel: 'telegram',
    send: async (message): Promise<Result<void, NotifyError>> => {
      if (!BOT_TOKEN_FORMAT.test(config.botToken)) {
        return fail('unauthorized', 'telegram bot token malformed')
      }
      const realUrl = new URL(`/bot${config.botToken}/sendMessage`, API_ORIGIN)
      const result = await requestJson(
        new URL(REDACTED_PATH, API_ORIGIN),
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(requestBody(config.chatId, message)),
        },
        {
          service: 'telegram',
          timeoutMs: TIMEOUT_MS,
          retries: 0,
          fetchImpl: withRealUrl(realUrl, config.fetchImpl ?? fetch),
        },
      )
      if (!result.ok) return err(toNotifyError(result.error))
      const reply = replySchema.safeParse(result.value.body)
      if (!reply.success || !reply.data.ok) {
        return fail('unknown', 'telegram reply not ok')
      }
      return ok(undefined)
    },
  }
}
