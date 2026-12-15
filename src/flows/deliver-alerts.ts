// The delivery step of the 5-minute job (architecture 7.5): sends the open alerts that still have a channel to reach
// (urgent → Telegram and email, normal → email) and the urgent repeats that are due (Telegram every
// `alerts.repeat_minutes`, or email when Telegram is not configured, then at most every 30 minutes). Each channel is
// sent and recorded on its own: a send happens outside any transaction, and its outcome is saved right after with
// `recordDelivery` (one short transaction), so a failure on one channel never holds back or re-sends the other.
// A channel without its env vars is passed as absent: counted and logged once per run; no channel at all while alerts
// are due is an error (and in the result), and so is a run where sends were tried and none got through, whatever the
// error, and a failed one was a repeat or was for an alert no channel had reached yet (`noChannelReached`). One channel
// failing for an alert the other already reached, in this run or an earlier one, is a log line only. A run stops
// starting sends after its time budget, skips a channel that is down (network, unauthorized, rate limited) for the
// rest of the run, and re-reads an alert right before a repeat.
// Logs ids, channels and error kinds only.
import {
  channelsToSend,
  repeatChannels,
  repeatIntervalMinutes,
  stopsRepeating,
  toNotifyMessage,
} from '#/modules/alerts'
import {
  findAlert,
  listAlertsDueForRepeat,
  listAlertsDueForSend,
  recordDelivery,
} from '#/modules/alerts/index.server'
import type { Alert } from '#/modules/alerts/index.server'
import type {
  ChannelOutcome,
  NotifyChannel,
  NotifyError,
  Notifier,
} from '#/modules/alerts'
import type { AppDb } from '#/platform/db/client'
import { logError, logErrorFields, logInfo } from '#/platform/log'

const MS_PER_MINUTE = 60_000
/** How long one run may keep starting sends; with the 10-minute job lease this keeps two runs from overlapping. */
export const DEFAULT_BUDGET_MS = 3 * MS_PER_MINUTE
/**
 * After one of these, the channel is not tried again in the same run. `rate_limited` is a spent quota (Resend's daily
 * limit): every further send in the run would be refused too, and would only add load.
 */
const CHANNEL_DOWN_KINDS: ReadonlySet<NotifyError['kind']> = new Set([
  'network',
  'unauthorized',
  'rate_limited',
])
const CHANNEL_ORDER: readonly NotifyChannel[] = ['telegram', 'email']
const UNEXPECTED: NotifyError = {
  kind: 'unknown',
  detail: 'notifier threw',
}

export interface DeliverAlertsDeps {
  readonly db: AppDb
  readonly now: () => Date
  /** `alerts.repeat_minutes`. */
  readonly repeatMinutes: number
  /** The admin origin; the alert's admin link becomes a button only when it is https (Telegram refuses others). */
  readonly adminOrigin: string
  readonly previousAdminOrigin?: string
  /** Built only when the channel's env vars are set. */
  readonly notifiers: {
    readonly telegram?: Notifier
    readonly email?: Notifier
  }
  /** Stop starting sends after this many milliseconds (default 3 minutes); the rest wait for the next run. */
  readonly budgetMs?: number
  /**
   * Repeats of the alerts this picks wait until it no longer does (door codes paused: nothing re-checks the door-code
   * alerts, so repeating them says nothing new). First sends are never held. Default: none held.
   */
  readonly holdRepeats?: (alert: Alert) => boolean
}

export interface DeliverAlertsResult {
  readonly sent: number
  readonly failed: number
  /** Of `sent`: repeats (Telegram, or email when Telegram is not configured). */
  readonly repeated: number
  /** Sends skipped because the channel is not configured. */
  readonly notConfigured: number
  /** Sends left for the next run because the time budget was spent. */
  readonly deferred: number
  /** Sends skipped because their channel failed with `network`, `unauthorized` or `rate_limited` earlier in this run. */
  readonly skippedChannelDown: number
  /** Repeats dropped because the alert, re-read right before the send, was resolved or acknowledged (mode 1). */
  readonly repeatsStopped: number
  /** Repeats that were due but held (`holdRepeats`); they go on the first run without the hold. */
  readonly repeatsHeld: number
  /** Alerts were due but no channel is configured: nothing can reach the owner (logged as an error here too). */
  readonly noChannelConfigured: boolean
  /**
   * Sends were tried and none got through, whatever the error: a channel that is down (`network`, `unauthorized`,
   * `rate_limited`), one that refuses every message (`rejected`: a wrong chat id) or a vendor outage (`unknown`), and
   * at least one failed send was a repeat or was for an alert no channel had reached yet. Configured channels that
   * reach nobody are as silent as having none. One channel failing for an alert the other already reached, in this
   * run or an earlier one, is not this.
   */
  readonly noChannelReached: boolean
}

/** The origin to build buttons from, or undefined when it is not https (local dev): the link stays in the text. */
export function buttonOrigin(adminOrigin: string): string | undefined {
  return URL.canParse(adminOrigin) && new URL(adminOrigin).protocol === 'https:'
    ? adminOrigin
    : undefined
}

/**
 * The attempt number in the idempotency key `<alertId>:<channel>:<attemptNo>`: whole minutes since the alert was
 * created, plus one. Runs are 5 minutes apart, so each run's attempt has its own key, while the adapter's own retries
 * inside one attempt share it.
 */
export function attemptNumber(alert: Alert, now: Date): number {
  const minutes = Math.floor(
    (now.getTime() - alert.createdAt.getTime()) / MS_PER_MINUTE,
  )
  return Math.max(minutes, 0) + 1
}

interface Planned {
  readonly alert: Alert
  readonly channels: readonly NotifyChannel[]
  /** The channels of `channels` that are repeats (empty for a plain first send). */
  readonly repeatOn: readonly NotifyChannel[]
}

/** First sends and repeats, one entry per alert (an urgent alert may need its email retried and a Telegram repeat). */
function plan(
  due: readonly Alert[],
  repeats: readonly Alert[],
  repeatVia: readonly NotifyChannel[],
): readonly Planned[] {
  const repeatIds = new Set(repeats.map((a) => a.id))
  const fromDue = due.map((alert): Planned => {
    const first = channelsToSend(alert.severity, alert)
    const extra = repeatIds.has(alert.id)
      ? repeatVia.filter((c) => !first.includes(c))
      : []
    return { alert, channels: [...first, ...extra], repeatOn: extra }
  })
  const dueIds = new Set(due.map((a) => a.id))
  const onlyRepeats = repeats
    .filter((a) => !dueIds.has(a.id))
    .map((alert): Planned => ({
      alert,
      channels: repeatVia,
      repeatOn: repeatVia,
    }))
  return [...fromDue, ...onlyRepeats]
}

async function sendOn(
  notifier: Notifier,
  alert: Alert,
  deps: DeliverAlertsDeps,
  now: Date,
): Promise<ChannelOutcome> {
  const message = toNotifyMessage(alert, {
    adminOrigin: buttonOrigin(deps.adminOrigin),
    previousAdminOrigin: deps.previousAdminOrigin,
    idempotencyKey: `${alert.id}:${notifier.channel}:${attemptNumber(alert, now)}`,
  })
  try {
    const sent = await notifier.send(message)
    return { channel: notifier.channel, error: sent.ok ? null : sent.error }
  } catch (error: unknown) {
    // A port must not throw; if one does, the other channel still goes and this one is retried next run.
    logError('alert_send_threw', error, {
      alertId: alert.id,
      channel: notifier.channel,
    })
    return { channel: notifier.channel, error: UNEXPECTED }
  }
}

/** One channel of one alert to send in this run. */
interface Send {
  readonly alert: Alert
  readonly channel: NotifyChannel
  /** A repeat (re-read right before the send). */
  readonly isRepeat: boolean
}

/** What the run has done so far, plus the channels it learned are down or not configured. */
interface RunState {
  readonly result: DeliverAlertsResult
  readonly down: readonly NotifyChannel[]
  readonly unconfigured: Readonly<Record<NotifyChannel, number>>
  /**
   * Failed sends that leave the owner unreached: a repeat (the pager), or a first send for an alert that, as this run
   * read it, no channel had reached yet.
   */
  readonly unreachedFailures: number
}

const EMPTY_RESULT: DeliverAlertsResult = {
  sent: 0,
  failed: 0,
  repeated: 0,
  notConfigured: 0,
  deferred: 0,
  skippedChannelDown: 0,
  repeatsStopped: 0,
  repeatsHeld: 0,
  noChannelConfigured: false,
  noChannelReached: false,
}

const count = (
  state: RunState,
  field: Exclude<
    keyof DeliverAlertsResult,
    'noChannelConfigured' | 'noChannelReached'
  >,
  by = 1,
): RunState => ({
  ...state,
  result: { ...state.result, [field]: state.result[field] + by },
})

/** Saves a channel's outcome. A failed write is logged and the run goes on: at worst the send is repeated. */
async function recordSafely(
  deps: DeliverAlertsDeps,
  alert: Alert,
  outcome: ChannelOutcome,
): Promise<void> {
  try {
    await recordDelivery(deps.db, alert.id, [outcome], deps.now())
  } catch (error: unknown) {
    logError('alert_delivery_not_recorded', error, {
      alertId: alert.id,
      channel: outcome.channel,
    })
  }
}

/** The alert as it is now, or null when it must not be repeated (resolved, or acknowledged in mode 1). */
async function stillRepeating(
  deps: DeliverAlertsDeps,
  alert: Alert,
): Promise<Alert | null> {
  try {
    const fresh = await findAlert(deps.db, alert.id)
    return fresh === null || stopsRepeating(fresh) ? null : fresh
  } catch (error: unknown) {
    logError('alert_reread_failed', error, { alertId: alert.id })
    return null
  }
}

/**
 * A failed repeat always leaves the owner unreached: repeats are the pager. A failed first send does only when no channel
 * had reached the alert before this run; the other channel's retry of an alert already delivered is a log line.
 */
function leftUnreached(send: Send): boolean {
  return (
    send.isRepeat ||
    (send.alert.telegramSentAt === null && send.alert.emailSentAt === null)
  )
}

async function sendAndRecord(
  notifier: Notifier,
  send: Send,
  deps: DeliverAlertsDeps,
  state: RunState,
): Promise<RunState> {
  const outcome = await sendOn(notifier, send.alert, deps, deps.now())
  await recordSafely(deps, send.alert, outcome)
  if (outcome.error === null) {
    const sent = count(state, 'sent')
    return send.isRepeat ? count(sent, 'repeated') : sent
  }
  logInfo('alert_send_failed', {
    alertId: send.alert.id,
    channel: send.channel,
    kind: outcome.error.kind,
  })
  const counted = count(state, 'failed')
  const failed = leftUnreached(send)
    ? { ...counted, unreachedFailures: counted.unreachedFailures + 1 }
    : counted
  return CHANNEL_DOWN_KINDS.has(outcome.error.kind)
    ? { ...failed, down: [...failed.down, send.channel] }
    : failed
}

async function deliverOne(
  send: Send,
  deps: DeliverAlertsDeps,
  state: RunState,
): Promise<RunState> {
  const notifier = deps.notifiers[send.channel]
  if (notifier === undefined) {
    const skipped = state.unconfigured[send.channel] + 1
    return count(
      {
        ...state,
        unconfigured: { ...state.unconfigured, [send.channel]: skipped },
      },
      'notConfigured',
    )
  }
  if (state.down.includes(send.channel)) {
    return count(state, 'skippedChannelDown')
  }
  if (!send.isRepeat) return sendAndRecord(notifier, send, deps, state)
  const fresh = await stillRepeating(deps, send.alert)
  return fresh === null
    ? count(state, 'repeatsStopped')
    : sendAndRecord(notifier, { ...send, alert: fresh }, deps, state)
}

function sendsOf(planned: readonly Planned[]): readonly Send[] {
  return planned.flatMap(({ alert, channels, repeatOn }) =>
    channels.map((channel): Send => ({
      alert,
      channel,
      isRepeat: repeatOn.includes(channel),
    })),
  )
}

/** Once per run: each channel that is not configured, and the case where none is while alerts are due. */
function reportUnconfigured(
  state: RunState,
  deps: DeliverAlertsDeps,
  sends: number,
): RunState {
  for (const channel of CHANNEL_ORDER) {
    const skipped = state.unconfigured[channel]
    if (skipped > 0) {
      logInfo('alert_channel_not_configured', { channel, skipped })
    }
  }
  const none =
    sends > 0 && CHANNEL_ORDER.every((c) => deps.notifiers[c] === undefined)
  if (none) logErrorFields('alerts_no_channel_configured', { sends })
  return { ...state, result: { ...state.result, noChannelConfigured: none } }
}

/**
 * Sends were tried, nothing got through, and a failure left the owner unreached (`leftUnreached`). Any error kind
 * counts: a wrong chat id (`rejected`) or a vendor outage (`unknown`) reaches the owner no more than a revoked token
 * does. One failed run is enough: the monitor's grace (20 minutes on a 5-minute job) already absorbs a single
 * transient failure, so only a failure that lasts several runs reaches the owner through the monitor.
 */
function noChannelReached({ result, unreachedFailures }: RunState): boolean {
  return result.sent === 0 && unreachedFailures > 0
}

/**
 * Sends every due alert and repeat once, channel by channel, until the time budget is spent (the rest wait for the
 * next run). A channel that fails with `network`, `unauthorized` or `rate_limited` is not tried again in this run.
 */
export async function deliverAlerts(
  deps: DeliverAlertsDeps,
): Promise<DeliverAlertsResult> {
  const started = deps.now()
  const budgetMs = deps.budgetMs ?? DEFAULT_BUDGET_MS
  const due = await listAlertsDueForSend(deps.db)
  const configured = CHANNEL_ORDER.filter(
    (c) => deps.notifiers[c] !== undefined,
  )
  const repeatVia = repeatChannels(configured)
  const dueRepeats = await listAlertsDueForRepeat(
    deps.db,
    started,
    repeatIntervalMinutes(repeatVia, deps.repeatMinutes),
  )
  const isHeld = deps.holdRepeats ?? (() => false)
  const repeats = dueRepeats.filter((a) => !isHeld(a))
  const sends = sendsOf(plan(due, repeats, repeatVia))
  let state: RunState = {
    result: {
      ...EMPTY_RESULT,
      repeatsHeld: dueRepeats.length - repeats.length,
    },
    down: [],
    unconfigured: { telegram: 0, email: 0 },
    unreachedFailures: 0,
  }
  for (const [index, send] of sends.entries()) {
    if (deps.now().getTime() - started.getTime() >= budgetMs) {
      state = count(state, 'deferred', sends.length - index)
      logInfo('alerts_delivery_budget_spent', {
        deferred: sends.length - index,
      })
      break
    }
    state = await deliverOne(send, deps, state)
  }
  const reported = reportUnconfigured(state, deps, sends.length)
  const result = {
    ...reported.result,
    noChannelReached: noChannelReached(reported),
  }
  logInfo('alerts_delivered', { ...result })
  return result
}
