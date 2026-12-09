// apply-booking against a real Postgres in the awkward orders: two messages inside one
// Beds24 second (resolved by reading the booking), a webhook waiting behind a Beds24 write that holds the stay's lock,
// a message dated in the future, and one message delivered twice at the same moment.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { waitForAdvisoryLockWaiter } from '../../test/support/advisory-waiters'
import { applyBooking } from './apply-booking'
import {
  CUTOVER_ON,
  NOW,
  SETTINGS,
  WEBHOOK_SECRET,
  applyDeps,
  at,
  cipher,
  db,
  eventsOf,
  fakeSource,
  SHORT_LOCK_WAIT_MS,
  holdStayLock,
  linksOf,
  minutesAfter,
  newBookingId,
  resetTables,
  snapshot,
  stayIdOf,
  stayOf,
} from './beds24-flows.test-support'
import { handleBeds24Webhook } from './handle-beds24-webhook'
import { writeBackLinks } from './write-back-links'

beforeEach(resetTables)
afterAll(async () => {
  await resetTables()
  await db.$client.end()
})

const T = at('2027-01-01T10:00:00Z')
const LATER = at('2027-01-01T11:00:00Z')

const getBookingCalls = (source: ReturnType<typeof fakeSource>) =>
  source.calls().filter((c) => c.method === 'getBooking').length

describe('two messages inside one Beds24 second', () => {
  test('a re-delivered older message does not bring back a cancelled stay or issue a new link', async () => {
    const bookingId = newBookingId()
    const modify = snapshot({ bookingId, modifiedAt: T, numAdult: 3 })
    const cancel = { ...modify, status: 'cancelled' as const }
    const beds24 = fakeSource([modify])
    const deps = applyDeps(NOW, {}, beds24)

    await applyBooking(modify, 'webhook', deps)
    const stayId = await stayIdOf(bookingId)
    beds24.seed(cancel) // Beds24's booking is now cancelled, same modifiedTime
    const cancelled = await applyBooking(cancel, 'webhook', deps)
    // Beds24 retries the first webhook (our first answer was lost).
    const redelivered = await applyBooking(modify, 'webhook', deps)

    expect(cancelled).toMatchObject({ kind: 'applied', link: 'revoked' })
    expect(redelivered).toEqual({ kind: 'already_recorded' })
    expect(await stayOf(bookingId)).toMatchObject({ status: 'cancelled' })
    expect((await linksOf(stayId)).filter((l) => l.revokedAt === null)).toEqual(
      [],
    )
    expect(getBookingCalls(beds24)).toBe(2)
  })

  test('the booking as Beds24 has it now wins, whichever body came last', async () => {
    const bookingId = newBookingId()
    const first = snapshot({ bookingId, modifiedAt: T })
    const second = snapshot({ bookingId, modifiedAt: T, numAdult: 4 })
    const beds24 = fakeSource([first])
    const deps = applyDeps(NOW, {}, beds24)
    await applyBooking(first, 'webhook', deps)

    // Beds24 still holds the first version: the second body is not trusted.
    const notTrusted = await applyBooking(second, 'webhook', deps)
    expect(notTrusted).toEqual({ kind: 'already_recorded' })
    expect(await stayOf(bookingId)).toMatchObject({ numAdult: 2 })

    beds24.seed(second)
    const applied = await applyBooking(second, 'pull', deps)
    expect(applied).toMatchObject({
      kind: 'applied',
      changes: ['guests_count_changed'],
    })
    expect(await stayOf(bookingId)).toMatchObject({ numAdult: 4 })
    expect(await eventsOf(bookingId)).toHaveLength(1)
  })

  test('a fresh read of a same-second reinstatement wins: the stay is booked again with a new link', async () => {
    const bookingId = newBookingId()
    const T0 = at('2027-01-01T09:00:00Z')
    await applyBooking(
      snapshot({ bookingId, modifiedAt: T0 }),
      'webhook',
      applyDeps(),
    )
    const stayId = await stayIdOf(bookingId)
    const cancel = snapshot({ bookingId, modifiedAt: T, status: 'cancelled' })
    const reinstated = snapshot({ bookingId, modifiedAt: T }) // Beds24's final state of second T
    const beds24 = fakeSource([reinstated])
    const deps = applyDeps(NOW, {}, beds24)
    const cancelled = await applyBooking(cancel, 'webhook', deps)
    expect(cancelled).toMatchObject({ kind: 'applied', link: 'revoked' })

    const webhook = await applyBooking(reinstated, 'webhook', deps)
    const pull = await applyBooking(reinstated, 'pull', deps)

    expect(webhook).toMatchObject({ kind: 'applied', link: 'issued' })
    expect(pull).toEqual({ kind: 'already_recorded' })
    expect(await stayOf(bookingId)).toMatchObject({ status: 'confirmed' })
    expect(
      (await linksOf(stayId)).filter((l) => l.revokedAt === null),
    ).toHaveLength(1)
    expect(await eventsOf(bookingId)).toHaveLength(2)
  })

  test('a re-delivered reinstatement message alone never brings back a cancelled stay: Beds24 is read', async () => {
    const bookingId = newBookingId()
    const confirmed = snapshot({ bookingId, modifiedAt: T })
    const cancelled = { ...confirmed, status: 'cancelled' as const }
    const beds24 = fakeSource([cancelled])
    const deps = applyDeps(NOW, {}, beds24)
    await applyBooking(confirmed, 'webhook', deps)
    await applyBooking(cancelled, 'webhook', deps)

    // Beds24 still says cancelled: the re-delivered confirmed body is not trusted.
    const outcome = await applyBooking(confirmed, 'pull', deps)

    expect(outcome.kind).not.toBe('applied')
    expect(await stayOf(bookingId)).toMatchObject({ status: 'cancelled' })
    const stayId = await stayIdOf(bookingId)
    expect((await linksOf(stayId)).filter((l) => l.revokedAt === null)).toEqual(
      [],
    )
  })

  test('when Beds24 cannot be read the tie is a conflict and nothing changes', async () => {
    const bookingId = newBookingId()
    const first = snapshot({ bookingId, modifiedAt: T })
    const beds24 = fakeSource([first])
    await applyBooking(first, 'webhook', applyDeps(NOW, {}, beds24))
    beds24.failNext('getBooking', { kind: 'network', detail: 'down' })

    const outcome = await applyBooking(
      { ...first, status: 'cancelled' },
      'pull',
      applyDeps(NOW, {}, beds24),
    )
    const withoutApi = await applyBooking(
      { ...first, status: 'cancelled' },
      'pull',
      applyDeps(NOW, {}, null),
    )

    expect(outcome).toEqual({ kind: 'conflict', reason: 'tie_unresolved' })
    expect(withoutApi).toEqual({ kind: 'conflict', reason: 'tie_unresolved' })
    expect(await stayOf(bookingId)).toMatchObject({ status: 'confirmed' })
  })

  test('the webhook answers 500 for a tie it could not resolve, so Beds24 retries', async () => {
    const bookingId = newBookingId()
    const first = snapshot({ bookingId, modifiedAt: T })
    const beds24 = fakeSource([first])
    await applyBooking(first, 'webhook', applyDeps(NOW, {}, beds24))
    beds24.seed({ ...first, status: 'cancelled' })
    beds24.failNext('getBooking', { kind: 'rate_limited', detail: '429' })

    const response = await handleBeds24Webhook(
      beds24.webhookRequest(bookingId, WEBHOOK_SECRET),
      { ...applyDeps(NOW, {}, beds24), source: beds24 },
    )
    const retry = await handleBeds24Webhook(
      beds24.webhookRequest(bookingId, WEBHOOK_SECRET),
      { ...applyDeps(NOW, {}, beds24), source: beds24 },
    )

    expect(response).toEqual({ kind: 'retry_later' })
    expect(retry).toEqual({ kind: 'accepted' })
    expect(await stayOf(bookingId)).toMatchObject({ status: 'cancelled' })
  })

  test('an exact re-delivery reads nothing from Beds24', async () => {
    const bookingId = newBookingId()
    const message = snapshot({ bookingId, modifiedAt: T })
    const beds24 = fakeSource([message])
    const deps = applyDeps(NOW, {}, beds24)
    await applyBooking(message, 'webhook', deps)

    expect(await applyBooking(message, 'pull', deps)).toEqual({
      kind: 'already_recorded',
    })
    expect(getBookingCalls(beds24)).toBe(0)
  })
})

describe('one message delivered twice at the same moment', () => {
  test('one is applied, the other is already recorded: one stay, one link, one event', async () => {
    const bookingId = newBookingId()
    const message = snapshot({ bookingId, modifiedAt: T })

    const outcomes = await Promise.all([
      applyBooking(message, 'webhook', applyDeps()),
      applyBooking(message, 'pull', applyDeps()),
    ])

    expect(outcomes.map((o) => o.kind).sort()).toEqual([
      'already_recorded',
      'applied',
    ])
    expect(await linksOf(await stayIdOf(bookingId))).toHaveLength(1)
    expect(await eventsOf(bookingId)).toHaveLength(1)
  })

  test('the same change of a known stay twice at once: applied once', async () => {
    const bookingId = newBookingId()
    await applyBooking(
      snapshot({ bookingId, modifiedAt: T }),
      'webhook',
      applyDeps(),
    )
    const change = snapshot({ bookingId, modifiedAt: LATER, numAdult: 3 })

    const outcomes = await Promise.all([
      applyBooking(change, 'webhook', applyDeps()),
      applyBooking(change, 'pull', applyDeps()),
    ])

    expect(outcomes.map((o) => o.kind).sort()).toEqual([
      'already_recorded',
      'applied',
    ])
    expect(await stayOf(bookingId)).toMatchObject({ numAdult: 3 })
    expect(await eventsOf(bookingId)).toHaveLength(2)
  })
})

describe('waiting for the stay lock', () => {
  test('an apply waits for the lock wait behind a write-back holding the lock, then reports a conflict', async () => {
    const beds24 = fakeSource()
    const booking = snapshot({ bookingId: newBookingId(), modifiedAt: T })
    beds24.seed(booking)
    await applyBooking(booking, 'webhook', applyDeps())
    let open: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      open = resolve
    })
    let inCall: () => void = () => undefined
    const calling = new Promise<void>((resolve) => {
      inCall = resolve
    })
    const slow = {
      getBooking: beds24.getBooking,
      writeGuestLink: async (
        input: Parameters<typeof beds24.writeGuestLink>[0],
      ) => {
        inCall()
        await gate
        return beds24.writeGuestLink(input)
      },
    }
    const run = writeBackLinks({
      db,
      cipher,
      source: slow,
      now: () => NOW,
      settings: { cutoverOn: CUTOVER_ON, stayTimes: SETTINGS.stayTimes },
    })
    await calling

    const startedAt = Date.now()
    const outcome = await applyBooking(
      { ...booking, modifiedAt: LATER, status: 'cancelled' },
      'webhook',
      { ...applyDeps(), lockWaitMs: SHORT_LOCK_WAIT_MS },
    )
    const waitedMs = Date.now() - startedAt
    open()
    await run

    expect(outcome).toEqual({ kind: 'conflict', reason: 'lock_timeout' })
    expect(waitedMs).toBeGreaterThanOrEqual(SHORT_LOCK_WAIT_MS - 50)
    expect(waitedMs).toBeLessThan(SHORT_LOCK_WAIT_MS * 10)
    expect(await stayOf(booking.bookingId)).toMatchObject({
      status: 'confirmed',
    })
    // Beds24 (or the pull) retries once the lock is free.
    const retried = await applyBooking(
      { ...booking, modifiedAt: LATER, status: 'cancelled' },
      'webhook',
      applyDeps(),
    )
    expect(retried).toMatchObject({ kind: 'applied', link: 'revoked' })
  })

  test('an apply that waits less than the timeout goes ahead once the lock is free', async () => {
    const bookingId = newBookingId()
    await applyBooking(
      snapshot({ bookingId, modifiedAt: T }),
      'webhook',
      applyDeps(),
    )
    const lock = await holdStayLock(await stayIdOf(bookingId))

    const applying = applyBooking(
      snapshot({ bookingId, modifiedAt: LATER, numAdult: 3 }),
      'webhook',
      applyDeps(),
    )
    // Free the lock only once the apply is seen waiting for it.
    await waitForAdvisoryLockWaiter(db, 'the stay lock')
    await lock.release()

    expect(await applying).toMatchObject({ kind: 'applied' })
    expect(await stayOf(bookingId)).toMatchObject({ numAdult: 3 })
  })
})

describe('a message dated in the future', () => {
  test('is recorded as ignored and does not freeze the booking', async () => {
    const bookingId = newBookingId()
    await applyBooking(
      snapshot({ bookingId, modifiedAt: T }),
      'webhook',
      applyDeps(),
    )

    const future = await applyBooking(
      snapshot({
        bookingId,
        modifiedAt: at('2099-01-01T00:00:00Z'),
        status: 'cancelled',
      }),
      'webhook',
      applyDeps(),
    )
    const real = await applyBooking(
      snapshot({ bookingId, modifiedAt: LATER, numAdult: 3 }),
      'pull',
      applyDeps(),
    )

    expect(future).toMatchObject({ kind: 'ignored', reason: 'future_time' })
    expect(real).toMatchObject({ kind: 'applied' })
    expect(await stayOf(bookingId)).toMatchObject({
      status: 'confirmed',
      numAdult: 3,
    })
    expect((await eventsOf(bookingId)).map((e) => e.outcome)).toEqual([
      'applied',
      'ignored',
      'applied',
    ])
  })

  test('a few minutes of clock skew is not the future', async () => {
    const bookingId = newBookingId()
    const outcome = await applyBooking(
      snapshot({ bookingId, modifiedAt: minutesAfter(NOW, 4) }),
      'webhook',
      applyDeps(),
    )
    expect(outcome).toMatchObject({ kind: 'applied' })
  })
})
