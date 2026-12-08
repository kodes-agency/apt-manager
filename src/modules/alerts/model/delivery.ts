// Delivery routing and bookkeeping as pure data: which channels an alert still needs, and the new sent/error state
// after an attempt. The flow does the sending and saves what these return.
import { NOTIFY_ERROR_KINDS } from '../notifier'
import type { NotifyChannel, NotifyError } from '../notifier'
import type { AlertSeverity } from './alert-kinds'

export interface DeliveryState {
  readonly telegramSentAt: Date | null
  readonly emailSentAt: Date | null
  readonly lastSentAt: Date | null
  /** "channel: kind" pairs only (for example "telegram: network"). Never a vendor message. */
  readonly deliveryError: string | null
}

/** The result of one send attempt: `error` is null when it worked. */
export interface ChannelOutcome {
  readonly channel: NotifyChannel
  readonly error: NotifyError | null
}

const CHANNELS_BY_SEVERITY: Readonly<
  Record<AlertSeverity, readonly NotifyChannel[]>
> = {
  urgent: ['telegram', 'email'],
  normal: ['email'],
}

function sentAtOf(state: DeliveryState, channel: NotifyChannel): Date | null {
  return channel === 'telegram' ? state.telegramSentAt : state.emailSentAt
}

/** Channels the alert still has to reach: urgent = Telegram and email, normal = email. Delivered ones are skipped. */
export function channelsToSend(
  severity: AlertSeverity,
  state: DeliveryState,
): readonly NotifyChannel[] {
  return CHANNELS_BY_SEVERITY[severity].filter(
    (channel) => sentAtOf(state, channel) === null,
  )
}

/**
 * Where an urgent repeat goes: Telegram when it is configured, email when it is the only channel, so an urgent alert
 * is never a single email. Never both: email every few minutes next to a working Telegram would be spam.
 */
export function repeatChannels(
  configured: readonly NotifyChannel[],
): readonly NotifyChannel[] {
  return configured.includes('telegram') ? ['telegram'] : ['email']
}

/** Email repeats are at most this often: a mailbox is not a pager, and a mail plan has a daily quota. */
export const EMAIL_REPEAT_MIN_MINUTES = 30

/** How long to wait between repeats on these channels: `alerts.repeat_minutes`, but never under 30 by email. */
export function repeatIntervalMinutes(
  via: readonly NotifyChannel[],
  repeatMinutes: number,
): number {
  return via.includes('telegram')
    ? repeatMinutes
    : Math.max(repeatMinutes, EMAIL_REPEAT_MIN_MINUTES)
}

const FAILURE_SEPARATOR = '; '
const CHANNEL_ORDER: readonly NotifyChannel[] = ['telegram', 'email']

/** The stored "channel: kind" pairs, by channel. Anything that is not exactly a pair of ours is dropped. */
function failuresOf(state: DeliveryState): ReadonlyMap<NotifyChannel, string> {
  const pairs = (state.deliveryError ?? '').split(FAILURE_SEPARATOR)
  return new Map(
    CHANNEL_ORDER.flatMap((channel) => {
      const pair = pairs.find((p) =>
        NOTIFY_ERROR_KINDS.some((kind) => p === `${channel}: ${kind}`),
      )
      return pair === undefined ? [] : [[channel, pair] as const]
    }),
  )
}

/**
 * The failures that still stand: the earlier ones of channels this attempt did not reach, plus this attempt's own.
 * A success clears only its own channel's failure, so a repeat to Telegram never hides an email problem.
 */
function describeFailures(
  state: DeliveryState,
  outcomes: readonly ChannelOutcome[],
): string | null {
  const touched = new Set(outcomes.map((o) => o.channel))
  const earlier = failuresOf(state)
  const standing = CHANNEL_ORDER.flatMap((channel) => {
    const outcome = outcomes.find((o) => o.channel === channel)
    if (outcome?.error) return [`${channel}: ${outcome.error.kind}`]
    const kept = touched.has(channel) ? undefined : earlier.get(channel)
    return kept === undefined ? [] : [kept]
  })
  return standing.length === 0 ? null : standing.join(FAILURE_SEPARATOR)
}

/**
 * The state after an attempt. `lastSentAt` moves only when something was delivered, so a failed repeat is retried.
 * A channel's sent time is the first delivery: a repeat does not overwrite it.
 */
export function applyDelivery(
  state: DeliveryState,
  outcomes: readonly ChannelOutcome[],
  now: Date,
): DeliveryState {
  if (outcomes.length === 0) return state
  const delivered = (channel: NotifyChannel): boolean =>
    outcomes.some((o) => o.channel === channel && o.error === null)
  return {
    telegramSentAt: delivered('telegram')
      ? (state.telegramSentAt ?? now)
      : state.telegramSentAt,
    emailSentAt: delivered('email')
      ? (state.emailSentAt ?? now)
      : state.emailSentAt,
    lastSentAt: outcomes.some((o) => o.error === null) ? now : state.lastSentAt,
    deliveryError: describeFailures(state, outcomes),
  }
}

/** Admin shows a banner when delivery failed and no channel ever reached the owner. */
export function needsDeliveryBanner(state: DeliveryState): boolean {
  return (
    state.deliveryError !== null &&
    state.telegramSentAt === null &&
    state.emailSentAt === null
  )
}
