// "Send a test alert" on the settings page (go-live gate 6): the flow sends one fixed message per configured channel;
// this shapes the answer for the page, one line per channel in plain words. At most one test per 30 seconds for the
// whole process (in memory, see send-test-alert.ts).
import type { AppServices } from '#/flows/services'
import { createTestAlertGate, sendTestAlert } from '#/flows/send-test-alert'
import type {
  TestAlertChannelResult,
  TestAlertGate,
} from '#/flows/send-test-alert'

export interface TestAlertChannelView {
  readonly channel: 'telegram' | 'email'
  readonly label: string
  readonly outcome: 'sent' | 'failed' | 'not_set_up'
  /** What went wrong, in plain words; null unless failed. */
  readonly reason: string | null
}

export type TestAlertView =
  | { readonly kind: 'too_soon'; readonly waitSeconds: number }
  | {
      readonly kind: 'done'
      readonly channels: readonly TestAlertChannelView[]
    }

const FAILURE_WORDS: Readonly<
  Record<Extract<TestAlertChannelResult, { kind: 'failed' }>['reason'], string>
> = {
  network: 'could not reach the service',
  rate_limited: 'the service asked us to slow down',
  unauthorized: 'the service refused the key or token',
  rejected: 'the service refused the message (check the chat id or addresses)',
  unknown: 'an unexpected error',
}

const LABELS = { telegram: 'Telegram', email: 'Email' } as const

function channelView(
  channel: 'telegram' | 'email',
  result: TestAlertChannelResult,
): TestAlertChannelView {
  return {
    channel,
    label: LABELS[channel],
    outcome: result.kind,
    reason: result.kind === 'failed' ? FAILURE_WORDS[result.reason] : null,
  }
}

const processGate = createTestAlertGate()

export async function sendTestAlertFromAdmin(
  services: Pick<AppServices, 'db' | 'notifiers' | 'now'>,
  gate: TestAlertGate = processGate,
): Promise<TestAlertView> {
  const started = gate.tryStart(services.now())
  if (!started.ok) return { kind: 'too_soon', waitSeconds: started.waitSeconds }
  const results = await sendTestAlert(services)
  return {
    kind: 'done',
    channels: [
      channelView('telegram', results.telegram),
      channelView('email', results.email),
    ],
  }
}
