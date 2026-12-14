// What every BookingSource must do, whatever is behind it: the same cases run against the fake source and against the
// Beds24 adapter (on replayed replies). The cases cover result kinds, error mapping, "never a second GUESTLINK item",
// the order of a list, and the webhook door.
import { describe, expect, test } from 'vitest'
import type { BookingSource, SourceError } from '#/modules/stays'
import { bookingSnapshotSchema } from '#/modules/stays'

/** The bookings the harness account holds, read from its exchanges (a recording changes them, the cases do not). */
export interface BookingFacts {
  /** The ids a list read returns, in the vendor's order. */
  readonly listed: readonly number[]
  /** A booking that already has a GUESTLINK item, and that item's id. */
  readonly withLink: { readonly bookingId: number; readonly itemId: number }
  /** A booking with no GUESTLINK item. */
  readonly withoutLink: number
  /** An id the vendor does not have. */
  readonly unknown: number
  /** A booking the vendor has but that does not map to a snapshot (in the `unmappable` set-up). */
  readonly unmappable: number
}

export const LINK_URL =
  'https://apt.example.test/s/BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB'
export const WEBHOOK_SECRET = 's'.repeat(64)

export interface BookingSourceSetup {
  readonly source: BookingSource
  /** Differences between what was sent and what the recordings show; empty in a good run. */
  readonly problems: () => readonly string[]
}

export interface WebhookRequests {
  readonly valid: () => Request
  readonly wrongSecret: () => Request
  readonly noSecret: () => Request
  readonly notJson: () => Request
}

export interface BookingSourceHarness {
  readonly facts: BookingFacts
  readonly healthy: () => Promise<BookingSourceSetup>
  /** Every read and write fails the way the vendor reports `kind`. */
  readonly failing: (kind: SourceError['kind']) => Promise<BookingSourceSetup>
  /** A healthy source where the booking `facts.unmappable` does not map (departure on the arrival day). */
  readonly unmappable: () => Promise<BookingSourceSetup>
  /** Webhook requests for the booking `facts.withLink.bookingId`. */
  readonly webhooks: () => WebhookRequests
}

const FAILURE_KINDS: readonly SourceError['kind'][] = [
  'unauthorized',
  'rate_limited',
  'network',
  'invalid_response',
  'rejected',
  'unknown',
]

const QUERY = {
  modifiedSince: new Date('2026-12-07T09:45:00.123Z'),
  departureFrom: '2026-12-06',
}

type Source = BookingSource
type WriteInput = Parameters<Source['writeGuestLink']>[0]

const operationsOf = (facts: BookingFacts) =>
  [
    ['listChanged', (s: Source) => s.listChanged(QUERY)],
    ['getBooking', (s: Source) => s.getBooking(facts.withLink.bookingId)],
    [
      'writeGuestLink',
      (s: Source) =>
        s.writeGuestLink({
          bookingId: facts.withoutLink,
          infoItemId: null,
          url: LINK_URL,
        }),
    ],
  ] as const

function errorOf(result: { ok: boolean; error?: unknown }): SourceError {
  if (result.ok) throw new Error('expected a failure')
  return result.error as SourceError
}

export function bookingSourceContract(
  name: string,
  harness: BookingSourceHarness,
): void {
  const { facts } = harness
  const write = (over: Partial<WriteInput> = {}): WriteInput => ({
    bookingId: facts.withoutLink,
    infoItemId: null,
    url: LINK_URL,
    ...over,
  })

  describe(`BookingSource contract: ${name}`, () => {
    describe('listChanged', () => {
      test('returns valid snapshots in the vendor order and reports none as invalid', async () => {
        const { source, problems } = await harness.healthy()

        const result = await source.listChanged(QUERY)

        expect(result.ok).toBe(true)
        if (!result.ok) return
        expect(result.value.invalid).toEqual([])
        for (const snapshot of result.value.snapshots) {
          expect(bookingSnapshotSchema.safeParse(snapshot).success).toBe(true)
        }
        const ids = result.value.snapshots.map((b) => b.bookingId)
        expect(ids.filter((id) => facts.listed.includes(id))).toEqual(
          facts.listed,
        )
        expect(problems()).toEqual([])
      })

      test('a read twice gives the same answer', async () => {
        const { source } = await harness.healthy()

        const first = await source.listChanged(QUERY)
        const second = await source.listChanged(QUERY)

        expect(second).toEqual(first)
      })

      test('a query that cannot be sent is refused as unknown', async () => {
        const { source } = await harness.healthy()

        for (const bad of [
          { ...QUERY, modifiedSince: new Date(Number.NaN) },
          { ...QUERY, departureFrom: '2026-13-45' },
        ]) {
          expect(errorOf(await source.listChanged(bad)).kind).toBe('unknown')
        }
      })
    })

    describe('getBooking', () => {
      test('returns the snapshot with its GUESTLINK item', async () => {
        const { source, problems } = await harness.healthy()

        const result = await source.getBooking(facts.withLink.bookingId)

        expect(result.ok).toBe(true)
        if (!result.ok) return
        expect(result.value?.bookingId).toBe(facts.withLink.bookingId)
        expect(result.value?.guestLinkItem?.id).toBe(facts.withLink.itemId)
        expect(problems()).toEqual([])
      })

      test('a booking the vendor does not have is null, not an error', async () => {
        const { source } = await harness.healthy()

        expect(await source.getBooking(facts.unknown)).toEqual({
          ok: true,
          value: null,
        })
      })

      test('a booking that does not map is invalid_response, not null', async () => {
        const { source, problems } = await harness.unmappable()

        const result = await source.getBooking(facts.unmappable)

        expect(errorOf(result).kind).toBe('invalid_response')
        expect(problems()).toEqual([])
      })

      test.each([0, -1, 1.5, Number.NaN])(
        'the id %s is refused as unknown',
        async (id) => {
          const { source } = await harness.healthy()

          expect(errorOf(await source.getBooking(id)).kind).toBe('unknown')
        },
      )
    })

    describe('writeGuestLink', () => {
      test('an initial link cannot be sent to a different property', async () => {
        const { source } = await harness.healthy()
        const result = await source.writeGuestLink({
          ...write(),
          chat: {
            propertyId: 0,
            roomId: 1,
            arrival: '2027-01-01',
            departure: '2027-01-02',
            channel: 'airbnb',
          },
        })
        expect(result.ok).toBe(false)
      })

      test('writing twice never makes a second item: the second call finds the first', async () => {
        const { source, problems } = await harness.healthy()

        const first = await source.writeGuestLink(write())
        const second = await source.writeGuestLink(write())

        expect(first.ok).toBe(true)
        expect(second).toEqual(first)
        expect(problems()).toEqual([])
      })

      test('an update by the stored item id keeps that id', async () => {
        const { source, problems } = await harness.healthy()

        const result = await source.writeGuestLink(
          write({
            bookingId: facts.withLink.bookingId,
            infoItemId: facts.withLink.itemId,
          }),
        )

        expect(result).toEqual({
          ok: true,
          value: { infoItemId: facts.withLink.itemId },
        })
        expect(problems()).toEqual([])
      })

      test('an item id the vendor no longer has is refused, not recreated', async () => {
        const { source } = await harness.healthy()

        const result = await source.writeGuestLink(
          write({ bookingId: facts.withLink.bookingId, infoItemId: 424242 }),
        )

        expect(errorOf(result).kind).toBe('rejected')
      })

      test('a booking the vendor does not have is refused', async () => {
        const { source } = await harness.healthy()

        const result = await source.writeGuestLink(
          write({ bookingId: facts.unknown }),
        )

        expect(errorOf(result).kind).toBe('rejected')
      })

      test.each([
        ['a booking id of 0', { bookingId: 0 }],
        ['an item id of 0', { infoItemId: 0 }],
        ['a link that is not https', { url: 'http://apt.example.test/s/x' }],
        ['a link that is not a URL', { url: 'not a url' }],
      ])('%s is refused as unknown', async (_label, over) => {
        const { source } = await harness.healthy()

        expect(errorOf(await source.writeGuestLink(write(over))).kind).toBe(
          'unknown',
        )
      })
    })

    describe('a vendor failure comes back as the port error, never as a throw, with no vendor text', () => {
      test.each(
        FAILURE_KINDS.flatMap((kind) =>
          (['listChanged', 'getBooking', 'writeGuestLink'] as const).map(
            (operation) => [kind, operation] as const,
          ),
        ),
      )('%s from %s', async (kind, operation) => {
        const { source } = await harness.failing(kind)
        const run = operationsOf(facts).find(([n]) => n === operation)?.[1]

        const result = (await run?.(source)) as { ok: boolean; error?: unknown }

        const error = errorOf(result)
        expect(error.kind).toBe(kind)
        expect(error.detail).not.toBe('')
        expect(error.detail).not.toContain('Token not valid')
      })
    })

    describe('parseWebhook', () => {
      test('a request with the secret and a booking body gives that booking', async () => {
        const { source } = await harness.healthy()

        const result = await source.parseWebhook(harness.webhooks().valid())

        expect(result.ok).toBe(true)
        if (result.ok) {
          expect(result.value.bookingId).toBe(facts.withLink.bookingId)
          expect(bookingSnapshotSchema.safeParse(result.value).success).toBe(
            true,
          )
        }
      })

      test.each([
        ['a wrong secret', 'wrongSecret'],
        ['no secret', 'noSecret'],
      ] as const)('%s is unauthorized', async (_label, which) => {
        const { source } = await harness.healthy()

        const result = await source.parseWebhook(harness.webhooks()[which]())

        expect(result.ok).toBe(false)
        if (!result.ok) expect(result.error.kind).toBe('unauthorized')
      })

      test('a body that is not JSON is an invalid body', async () => {
        const { source } = await harness.healthy()

        const result = await source.parseWebhook(harness.webhooks().notJson())

        expect(result.ok).toBe(false)
        if (!result.ok) expect(result.error.kind).toBe('invalid_body')
      })
    })
  })
}
