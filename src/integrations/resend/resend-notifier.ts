// Resend email Notifier (architecture sections 5 and 7.5): every alert goes by email. Plain-text mail only: the alert's
// words are never put into HTML. The admin link is appended as text.
//
// Retries: only a message that carries an `idempotencyKey` is sent with the `Idempotency-Key` header, and only then may
// a lost reply or a 5xx be retried (Resend answers the repeat with the first result instead of a second mail). Without
// a key nothing is retried: a repeat could send the same alert twice. The alert flow retries each channel on its own
// (7.5); it must keep the key the same for repeats of one delivery. Resend's API key sits in a header and no secret is
// in the URL, so `requestJson`'s host + path logging is safe as it is.
import { z } from 'zod'
import type { Notifier, NotifyError, NotifyMessage } from '#/modules/alerts'
import { requestJson } from '#/platform/http'
import type { HttpFailure } from '#/platform/http'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'

export interface ResendConfig {
  readonly apiKey: string
  /** The sender, `alerts@example.com` or `Name <alerts@example.com>`; its domain must be verified in Resend. */
  readonly from: string
  readonly to: string
  readonly fetchImpl?: typeof fetch
  /** Wait between retries (tests pass an instant one). */
  readonly sleep?: (ms: number) => Promise<void>
}

const EMAILS_URL = 'https://api.resend.com/emails'
const TIMEOUT_MS = 10_000
const LINE_BREAKS = /[\r\n]+/g
// Resend: at most 256 characters. Printable ASCII only, so the value is a safe header whatever the caller builds.
const IDEMPOTENCY_KEY = /^[\x21-\x7e]{1,256}$/
const RETRIES_WITH_KEY = 2

const replySchema = z.object({ id: z.string().min(1) })

function toNotifyError(failure: HttpFailure): NotifyError {
  if (failure.kind === 'timeout' || failure.kind === 'network') {
    return { kind: 'network', detail: 'resend not reachable' }
  }
  if (failure.kind === 'bad_body') {
    return { kind: 'unknown', detail: 'resend reply not readable' }
  }
  const { status } = failure
  if (status === 401 || status === 403) {
    return { kind: 'unauthorized', detail: 'resend refused the API key' }
  }
  if (status === 429) {
    return { kind: 'rate_limited', detail: 'resend rate limit' }
  }
  if (status >= 400 && status < 500) {
    return { kind: 'rejected', detail: 'resend rejected the email' }
  }
  return { kind: 'unknown', detail: 'resend server error' }
}

function bodyText(message: NotifyMessage): string {
  const { adminUrl, text } = message
  if (adminUrl === undefined || text.includes(adminUrl)) return text
  return `${text}\n\n${adminUrl}`
}

function requestBody(
  config: ResendConfig,
  message: NotifyMessage,
): Readonly<Record<string, unknown>> {
  return {
    from: config.from,
    to: [config.to],
    // A line break in a subject is never wanted, and the mail library must not have to guard against it.
    subject: message.title.replace(LINE_BREAKS, ' '),
    text: bodyText(message),
  }
}

/** The key when it is a valid header value, else undefined (the send then has no key and no retry). */
function usableKey(message: NotifyMessage): string | undefined {
  const { idempotencyKey } = message
  return idempotencyKey !== undefined && IDEMPOTENCY_KEY.test(idempotencyKey)
    ? idempotencyKey
    : undefined
}

export function createResendNotifier(config: ResendConfig): Notifier {
  return {
    channel: 'email',
    send: async (message): Promise<Result<void, NotifyError>> => {
      const key = usableKey(message)
      const result = await requestJson(
        new URL(EMAILS_URL),
        {
          method: 'POST',
          headers: {
            authorization: `Bearer ${config.apiKey}`,
            'content-type': 'application/json',
            ...(key === undefined ? {} : { 'idempotency-key': key }),
          },
          body: JSON.stringify(requestBody(config, message)),
        },
        {
          service: 'resend',
          timeoutMs: TIMEOUT_MS,
          retries: key === undefined ? 0 : RETRIES_WITH_KEY,
          idempotent: key !== undefined,
          fetchImpl: config.fetchImpl,
          ...(config.sleep === undefined ? {} : { sleep: config.sleep }),
        },
      )
      if (!result.ok) return err(toNotifyError(result.error))
      if (!replySchema.safeParse(result.value.body).success) {
        return err({ kind: 'unknown', detail: 'resend reply not understood' })
      }
      return ok(undefined)
    },
  }
}
