// In-memory Notifier for flow tests: records what it delivered and fails on script. Not for production wiring.
import type {
  Notifier,
  NotifyChannel,
  NotifyError,
  NotifyMessage,
} from '#/modules/alerts'
import { err, ok } from '#/shared/result'

export interface FakeNotifierOptions {
  /** Failures for the first attempts, in order; later attempts succeed. */
  readonly failures?: ReadonlyArray<NotifyError>
}

export interface FakeNotifier extends Notifier {
  /** Messages that were delivered (a copy: later sends do not change it). */
  readonly sent: ReadonlyArray<NotifyMessage>
  /** Every call to `send`, failed or not. */
  readonly attempts: number
  /** The next attempt fails with this error (queued after earlier ones). */
  readonly failNext: (error: NotifyError) => void
  /** Every attempt fails with this error until `succeedAgain`; queued failures still go first. */
  readonly failAlways: (error: NotifyError) => void
  readonly succeedAgain: () => void
}

export function createFakeNotifier(
  channel: NotifyChannel,
  options: FakeNotifierOptions = {},
): FakeNotifier {
  let sent: ReadonlyArray<NotifyMessage> = []
  let attempts = 0
  let queued: ReadonlyArray<NotifyError> = options.failures ?? []
  const always: { error: NotifyError | null } = { error: null }

  return {
    channel,
    get sent() {
      return sent
    },
    get attempts() {
      return attempts
    },
    failNext: (error) => {
      queued = [...queued, error]
    },
    failAlways: (error) => {
      always.error = error
    },
    succeedAgain: () => {
      always.error = null
    },
    send: (message) => {
      attempts += 1
      if (queued.length > 0) {
        const [next, ...rest] = queued
        queued = rest
        return Promise.resolve(err(next))
      }
      if (always.error !== null) return Promise.resolve(err(always.error))
      sent = [...sent, message]
      return Promise.resolve(ok(undefined))
    },
  }
}
