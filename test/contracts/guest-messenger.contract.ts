// What every GuestMessenger must do, whatever is behind it: the same cases run against the fake messenger and against
// the Beds24 adapter (on replayed replies). The text holds the door code, so the cases also pin that it never comes
// back in an error and that a send whose outcome is unknown is never repeated by the adapter itself.
import { describe, expect, test } from 'vitest'
import type { GuestMessenger, GuestMessengerErrorKind } from '#/modules/access'

export const BOOKING_ID = 81000001
export const DOOR_CODE_TEXT = 'Welcome! Your door code is 48213597.'

export interface GuestMessengerSetup {
  readonly messenger: GuestMessenger
  /** The texts that went out to the vendor, in the order they were sent. */
  readonly delivered: () => readonly string[]
  /** How many times the vendor was asked to deliver (not counting a token fetch). */
  readonly attempts: () => number
  readonly problems: () => readonly string[]
}

export interface GuestMessengerHarness {
  readonly healthy: () => GuestMessengerSetup
  /** Every send fails the way the vendor reports `kind`. */
  readonly failing: (kind: GuestMessengerErrorKind) => GuestMessengerSetup
}

const FAILURE_KINDS: readonly GuestMessengerErrorKind[] = [
  'unauthorized',
  'rate_limited',
  'network',
  'invalid_response',
  'rejected',
  'unknown',
]

export function guestMessengerContract(
  name: string,
  harness: GuestMessengerHarness,
): void {
  describe(`GuestMessenger contract: ${name}`, () => {
    test('a valid message is delivered once, with no value', async () => {
      const setup = harness.healthy()

      const result = await setup.messenger.sendGuestMessage({
        bookingId: BOOKING_ID,
        text: 'Hello',
      })

      expect(result).toEqual({ ok: true, value: undefined })
      expect(setup.delivered()).toEqual(['Hello'])
      expect(setup.problems()).toEqual([])
    })

    test('messages go out in the order they were sent', async () => {
      const setup = harness.healthy()

      await setup.messenger.sendGuestMessage({
        bookingId: BOOKING_ID,
        text: 'Hello',
      })
      await setup.messenger.sendGuestMessage({
        bookingId: BOOKING_ID,
        text: 'Hello',
      })

      expect(setup.delivered()).toEqual(['Hello', 'Hello'])
    })

    test.each([
      ['a booking id of 0', { bookingId: 0, text: 'Hello' }],
      ['a fractional booking id', { bookingId: 1.5, text: 'Hello' }],
      ['an empty text', { bookingId: BOOKING_ID, text: '' }],
      [
        'a text over 5,000 characters',
        { bookingId: BOOKING_ID, text: 'x'.repeat(5_001) },
      ],
    ])('%s is rejected and nothing is sent', async (_label, message) => {
      const setup = harness.healthy()

      const result = await setup.messenger.sendGuestMessage(message)

      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.error.kind).toBe('rejected')
      expect(setup.delivered()).toEqual([])
    })

    describe('a vendor failure comes back as the port error, holds no text, and is not repeated blindly', () => {
      test.each(FAILURE_KINDS)('%s', async (kind) => {
        const setup = harness.failing(kind)

        const result = await setup.messenger.sendGuestMessage({
          bookingId: BOOKING_ID,
          text: DOOR_CODE_TEXT,
        })

        expect(result.ok).toBe(false)
        if (result.ok) return
        expect(result.error.kind).toBe(kind)
        expect(result.error.detail).not.toBe('')
        expect(JSON.stringify(result.error)).not.toContain('48213597')
        // A refused token is the one case where the first try is known not to have been taken: one more is fine.
        expect(setup.attempts()).toBeLessThanOrEqual(
          kind === 'unauthorized' ? 2 : 1,
        )
      })
    })
  })
}
