// What every Notifier must do, whatever channel is behind it: the same cases run against the fake notifier and the
// Telegram, Resend and SES adapters (on fixture replies). Alert text holds no secrets, but a vendor may echo parts of the
// request, so the cases pin that no vendor text, token or key comes back in an error.
import { describe, expect, test } from 'vitest'
import type { Notifier, NotifyChannel, NotifyMessage } from '#/modules/alerts'
import { NOTIFY_ERROR_KINDS } from '#/modules/alerts'

type NotifyErrorKind = (typeof NOTIFY_ERROR_KINDS)[number]

export interface NotifierSetup {
  readonly notifier: Notifier
  /** The titles that went out to the vendor, in the order they were sent. */
  readonly delivered: () => readonly string[]
  /** How many times the vendor was asked to deliver. */
  readonly attempts: () => number
  readonly problems: () => readonly string[]
}

export interface NotifierHarness {
  readonly channel: NotifyChannel
  readonly healthy: () => NotifierSetup
  /** Every send fails the way the vendor reports `kind`. */
  readonly failing: (kind: NotifyErrorKind) => NotifierSetup
  /** Secrets configured in the adapter (token, key, chat id): none may appear in an error. */
  readonly secrets: readonly string[]
}

const ADMIN_URL = 'https://admin.example.test/admin/alerts/abc'

export const message = (over: Partial<NotifyMessage> = {}): NotifyMessage => ({
  title: 'Door code not confirmed',
  text: `Stay 1ebe43 needs a look\n${ADMIN_URL}`,
  urgency: 'urgent',
  adminUrl: ADMIN_URL,
  ...over,
})

const withoutButton = (): NotifyMessage => {
  const { adminUrl: _adminUrl, ...rest } = message()
  return rest
}

export function notifierContract(name: string, harness: NotifierHarness): void {
  describe(`Notifier contract: ${name}`, () => {
    test('has its channel', () => {
      expect(harness.healthy().notifier.channel).toBe(harness.channel)
    })

    test('a message with an admin link is delivered once, with no value', async () => {
      const setup = harness.healthy()

      const result = await setup.notifier.send(message())

      expect(result).toEqual({ ok: true, value: undefined })
      expect(setup.delivered()).toEqual(['Door code not confirmed'])
      expect(setup.problems()).toEqual([])
    })

    test('a message without an admin link is delivered too', async () => {
      const setup = harness.healthy()

      const result = await setup.notifier.send(withoutButton())

      expect(result.ok).toBe(true)
      expect(setup.problems()).toEqual([])
    })

    test('a message with an idempotency key is delivered once', async () => {
      const setup = harness.healthy()

      const result = await setup.notifier.send(
        message({ idempotencyKey: 'alert-1:email:1' }),
      )

      expect(result.ok).toBe(true)
      expect(setup.delivered()).toHaveLength(1)
    })

    test('messages go out in the order they were sent', async () => {
      const setup = harness.healthy()

      await setup.notifier.send(message({ title: 'First' }))
      await setup.notifier.send(message({ title: 'Second' }))

      expect(setup.delivered()).toEqual(['First', 'Second'])
    })

    describe('a vendor failure comes back as the port error, holds no secret, and is not repeated blindly', () => {
      test.each(NOTIFY_ERROR_KINDS)('%s', async (kind) => {
        const setup = harness.failing(kind)

        const result = await setup.notifier.send(message())

        expect(result.ok).toBe(false)
        if (result.ok) return
        expect(result.error.kind).toBe(kind)
        expect(result.error.detail).not.toBe('')
        for (const secret of harness.secrets) {
          expect(result.error.detail).not.toContain(secret)
        }
        // Without an idempotency key a repeat could send the alert twice, so no adapter repeats it.
        expect(setup.attempts()).toBe(1)
      })
    })
  })
}
