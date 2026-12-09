// "Send a test alert" (go-live gate 6: one alert per channel must arrive). One fixed message, with no personal data
// and no link, goes through each configured Notifier (Telegram, email) at once; the result per channel is sent,
// failed (the Notifier's error kind only, never the vendor's text) or not set up. One `test_alert_sent` audit row
// records the outcomes. No alert row is written: the test is not an alert and must not show on the alerts page.
// The 30-second gate is in memory (one process on Railway); a restart forgets it, which costs at most one extra test.
import type {
  Notifier,
  NotifyChannel,
  NotifyError,
  NotifyMessage,
} from '#/modules/alerts'
import { recordAudit } from '#/modules/audit/index.server'
import type { AppDb } from '#/platform/db/client'
import { logError, logInfo } from '#/platform/log'

/** At most one test per this many milliseconds. */
export const TEST_ALERT_INTERVAL_MS = 30_000
const MS_PER_SECOND = 1000

export const TEST_ALERT_MESSAGE: NotifyMessage = {
  title: 'Test alert',
  text: 'This is a test from the apartment admin. If you can read it, this alert channel works. Nothing to do.',
  urgency: 'normal',
}

export type TestAlertChannelResult =
  | { readonly kind: 'sent' }
  | { readonly kind: 'failed'; readonly reason: NotifyError['kind'] }
  | { readonly kind: 'not_set_up' }

export type TestAlertResults = Readonly<
  Record<NotifyChannel, TestAlertChannelResult>
>

export interface SendTestAlertDeps {
  readonly db: AppDb
  readonly notifiers: {
    readonly telegram?: Notifier
    readonly email?: Notifier
  }
}

async function sendOn(
  notifier: Notifier | undefined,
): Promise<TestAlertChannelResult> {
  if (notifier === undefined) return { kind: 'not_set_up' }
  try {
    const sent = await notifier.send(TEST_ALERT_MESSAGE)
    return sent.ok
      ? { kind: 'sent' }
      : { kind: 'failed', reason: sent.error.kind }
  } catch (error: unknown) {
    logError('test_alert_channel_threw', error, { channel: notifier.channel })
    return { kind: 'failed', reason: 'unknown' }
  }
}

/** The audit code of one channel's result. */
function outcomeCode(result: TestAlertChannelResult) {
  return result.kind === 'failed'
    ? (`failed_${result.reason}` as const)
    : result.kind
}

/** Sends the test message on both channels in parallel, then writes the audit row. */
export async function sendTestAlert(
  deps: SendTestAlertDeps,
): Promise<TestAlertResults> {
  const [telegram, email] = await Promise.all([
    sendOn(deps.notifiers.telegram),
    sendOn(deps.notifiers.email),
  ])
  const details = { telegram: outcomeCode(telegram), email: outcomeCode(email) }
  await recordAudit(deps.db, {
    actor: 'owner',
    action: 'test_alert_sent',
    subjectType: 'integration',
    subjectId: 'alert_channels',
    details,
  })
  logInfo('test_alert_sent', details)
  return { telegram, email }
}

export type TestAlertGateOutcome =
  { readonly ok: true } | { readonly ok: false; readonly waitSeconds: number }

export interface TestAlertGate {
  /** Starts a test unless one started less than 30 s ago; then says how long to wait (whole seconds, rounded up). */
  readonly tryStart: (now: Date) => TestAlertGateOutcome
}

export function createTestAlertGate(): TestAlertGate {
  let lastStartedAt: number | null = null
  return {
    tryStart: (now) => {
      const at = now.getTime()
      const waitMs =
        lastStartedAt === null ? 0 : lastStartedAt + TEST_ALERT_INTERVAL_MS - at
      if (waitMs > 0) {
        return { ok: false, waitSeconds: Math.ceil(waitMs / MS_PER_SECOND) }
      }
      lastStartedAt = at
      return { ok: true }
    },
  }
}
