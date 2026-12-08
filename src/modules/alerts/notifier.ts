// The Notifier port (architecture section 5): one implementation per channel (Telegram, Resend email) lives in
// integrations/. Messages come from alerts, so they hold no names, ID data, PINs or report text.
import type { Result } from '#/shared/result'
import { isAdminUrl } from './model/admin-link'

export type NotifyChannel = 'telegram' | 'email'
export type NotifyUrgency = 'urgent' | 'normal'

export const NOTIFY_ERROR_KINDS = [
  'network',
  'rate_limited',
  'unauthorized',
  'rejected',
  'unknown',
] as const

export interface NotifyError {
  readonly kind: (typeof NOTIFY_ERROR_KINDS)[number]
  /** For logs only. Never stored on the alert: a vendor may echo parts of the request. */
  readonly detail: string
}

export interface NotifyMessage {
  readonly title: string
  readonly text: string
  readonly urgency: NotifyUrgency
  readonly adminUrl?: string
  /**
   * Lets a channel retry a send without duplicating it (the Resend adapter sends it as its idempotency header).
   * Callers pass `<alertId>:<channel>:<attemptNo>`: one key per attempt, so a retried request is not sent twice.
   */
  readonly idempotencyKey?: string
}

export interface Notifier {
  readonly channel: NotifyChannel
  readonly send: (message: NotifyMessage) => Promise<Result<void, NotifyError>>
}

/** The part of a stored alert a message is made from. */
export interface MessageSource {
  readonly title: string
  readonly body: string
  readonly severity: NotifyUrgency
}

export interface MessageOptions {
  /** The admin origin: with it, the body's last line becomes the message's `adminUrl` when it is a valid admin link. */
  readonly adminOrigin?: string
  readonly idempotencyKey?: string
}

function lastLine(text: string): string {
  return text.split('\n').at(-1) ?? ''
}

/**
 * The body already ends with the admin link (built by alerts, see admin-link.ts). With `adminOrigin`, that last line
 * becomes `adminUrl` so a channel can render a button, but only if it is exactly a valid admin link: nothing else
 * ever reaches a button.
 */
export function toNotifyMessage(
  source: MessageSource,
  options: MessageOptions = {},
): NotifyMessage {
  const { adminOrigin, idempotencyKey } = options
  const link = lastLine(source.body)
  const hasButton = adminOrigin !== undefined && isAdminUrl(link, adminOrigin)
  return {
    title: source.title,
    text: source.body,
    urgency: source.severity,
    ...(hasButton ? { adminUrl: link } : {}),
    ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
  }
}
