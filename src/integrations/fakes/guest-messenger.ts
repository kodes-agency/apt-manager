// In-memory GuestMessenger for flow tests: records what it delivered and fails on script. Not for production wiring.
import type {
  GuestMessage,
  GuestMessenger,
  GuestMessengerError,
} from '#/modules/access'
import { err, ok } from '#/shared/result'

export interface FakeGuestMessenger extends GuestMessenger {
  /** Messages that were delivered (a copy: later sends do not change it). */
  readonly sent: readonly GuestMessage[]
  /** Every call to `sendGuestMessage`, failed or not. */
  readonly attempts: number
  readonly failNext: (error: GuestMessengerError) => void
  readonly failAlways: (error: GuestMessengerError) => void
  readonly succeedAgain: () => void
}

export function createFakeGuestMessenger(): FakeGuestMessenger {
  let sent: readonly GuestMessage[] = []
  let attempts = 0
  let queued: readonly GuestMessengerError[] = []
  let always: GuestMessengerError | null = null

  return {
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
      always = error
    },
    succeedAgain: () => {
      always = null
    },
    sendGuestMessage: (message) => {
      attempts += 1
      const next = queued.at(0)
      if (next !== undefined) {
        queued = queued.slice(1)
        return Promise.resolve(err(next))
      }
      if (always !== null) return Promise.resolve(err(always))
      sent = [...sent, { ...message }]
      return Promise.resolve(ok(undefined))
    },
  }
}
