// The 5-minute GUESTLINK write-back against a real Postgres and the fake booking source: look up before creating,
// never a second item, failures stored as fixed kinds and retried, the cut-over, and the per-stay try-lock.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import type { FakeBookingSource } from '#/integrations/fakes/booking-source'
import { lockStayLinks } from '#/modules/guest-links/index.server'
import type { BookingSnapshot } from '#/modules/stays'
import { applyBooking } from './apply-booking'
import {
  CUTOVER_ON,
  NOW,
  ORIGIN,
  SETTINGS,
  applyDeps,
  captureLogs,
  cipher,
  db,
  fakeSource,
  linksOf,
  minutesAfter,
  newBookingId,
  onlyLink,
  resetTables,
  snapshot,
  stayIdOf,
  stayOf,
} from './beds24-flows.test-support'
import { writeBackLinks } from './write-back-links'
import type { WriteBackLinksDeps } from './write-back-links'

beforeEach(resetTables)
afterAll(async () => {
  await resetTables()
  await db.$client.end()
})

const deps = (
  source: FakeBookingSource,
  now: Date = NOW,
  cutoverOn: string | null = CUTOVER_ON,
): WriteBackLinksDeps => ({
  db,
  cipher,
  source,
  now: () => now,
  settings: { cutoverOn, stayTimes: SETTINGS.stayTimes },
})

/** A booked stay with an unwritten link; the booking is seeded in `source` too. */
async function bookedStay(
  source: FakeBookingSource,
  over: Partial<BookingSnapshot> = {},
): Promise<{ readonly bookingId: number; readonly stayId: string }> {
  const booking = snapshot({ bookingId: newBookingId(), ...over })
  source.seed(booking)
  await applyBooking(booking, 'webhook', applyDeps())
  return {
    bookingId: booking.bookingId,
    stayId: await stayIdOf(booking.bookingId),
  }
}

const methods = (source: FakeBookingSource) =>
  source.calls().map((c) => c.method)

describe('writeBackLinks', () => {
  test('without a stored item id the adapter looks up and creates the item: one Beds24 read, not two', async () => {
    const source = fakeSource()
    const { bookingId, stayId } = await bookedStay(source)

    const result = await writeBackLinks(deps(source))

    expect(result.counts).toMatchObject({ written: 1, failed: 0 })
    // The look-up before a create is the adapter's (the fake models it inside writeGuestLink).
    expect(methods(source)).toEqual(['writeGuestLink'])
    const written = source.writtenLinks().at(0)
    expect(written).toMatchObject({ bookingId, created: true })
    expect(written?.url.startsWith(`${ORIGIN}/s/`)).toBe(true)
    expect(await onlyLink(stayId)).toMatchObject({
      writtenAt: NOW,
      hasUrl: false,
      lastWriteError: null,
    })
    expect(await stayOf(bookingId)).toMatchObject({
      beds24LinkItemId: written?.infoItemId,
    })
  })

  test('an existing GUESTLINK item is updated by id, never duplicated', async () => {
    const source = fakeSource()
    const { bookingId } = await bookedStay(source)
    const booking = source.bookings().find((b) => b.bookingId === bookingId)
    if (booking === undefined) throw new Error('not seeded')
    source.seed({ ...booking, guestLinkItem: { id: 555, text: 'older' } })

    await writeBackLinks(deps(source))

    expect(source.writtenLinks()).toEqual([
      expect.objectContaining({ infoItemId: 555, created: false }),
    ])
    expect(await stayOf(bookingId)).toMatchObject({ beds24LinkItemId: 555 })
  })

  test('a written link is not written again', async () => {
    const source = fakeSource()
    await bookedStay(source)
    await writeBackLinks(deps(source))
    const again = await writeBackLinks(deps(source, minutesAfter(NOW, 5)))
    expect(again.counts).toMatchObject({ pending: 0, written: 0 })
    expect(source.writtenLinks()).toHaveLength(1)
  })

  test('a failure is stored as its fixed kind and retried on the next run', async () => {
    const source = fakeSource()
    const { stayId } = await bookedStay(source)
    source.failNext('writeGuestLink', {
      kind: 'network',
      detail: 'timeout',
    })

    const first = await writeBackLinks(deps(source))

    expect(first.counts).toMatchObject({ written: 0, failed: 1 })
    expect(first.failures).toEqual([])
    expect(await onlyLink(stayId)).toMatchObject({
      writtenAt: null,
      writeAttempts: 1,
      lastWriteError: 'network',
      hasUrl: true,
    })

    const second = await writeBackLinks(deps(source, minutesAfter(NOW, 5)))
    expect(second.counts).toMatchObject({ written: 1 })
    expect(await onlyLink(stayId)).toMatchObject({
      writeAttempts: 1,
      lastWriteError: null,
    })
  })

  test('invalid_response is stored as unknown; the third failure returns the alert facts', async () => {
    const source = fakeSource()
    const { stayId } = await bookedStay(source)
    const bad = { kind: 'invalid_response', detail: 'odd reply' } as const
    source.failNext('writeGuestLink', bad)
    source.failNext('writeGuestLink', bad)
    source.failNext('writeGuestLink', bad)

    await writeBackLinks(deps(source))
    await writeBackLinks(deps(source, minutesAfter(NOW, 5)))
    const third = await writeBackLinks(deps(source, minutesAfter(NOW, 10)))

    const link = await onlyLink(stayId)
    expect(link).toMatchObject({ writeAttempts: 3, lastWriteError: 'unknown' })
    expect(third.failures).toEqual([
      {
        stayId,
        linkId: link.id,
        arrivalOn: '2027-01-10',
        checkInAt: new Date('2027-01-10T13:00:00Z'),
        writeAttempts: 3,
      },
    ])
    expect(source.writtenLinks()).toEqual([])
  })

  test('an update Beds24 refuses (item deleted there) clears the stored id; the next run creates', async () => {
    const source = fakeSource()
    const { bookingId, stayId } = await bookedStay(source)
    await writeBackLinks(deps(source))
    const booking = source.bookings().find((b) => b.bookingId === bookingId)
    if (booking === undefined) throw new Error('not seeded')
    // The owner deletes the item in Beds24; then the stay gets a new link (cancelled, then booked again).
    source.seed({ ...booking, guestLinkItem: null })
    const later = (minutes: number): BookingSnapshot => ({
      ...booking,
      modifiedAt: minutesAfter(booking.modifiedAt, minutes),
      guestLinkItem: undefined,
    })
    await applyBooking(
      { ...later(1), status: 'cancelled' },
      'webhook',
      applyDeps(),
    )
    await applyBooking(later(2), 'webhook', applyDeps())
    expect((await stayOf(bookingId))?.beds24LinkItemId).not.toBeNull()

    const refused = await writeBackLinks(deps(source, minutesAfter(NOW, 5)))
    expect(refused.counts).toMatchObject({ failed: 1 })
    expect(await stayOf(bookingId)).toMatchObject({ beds24LinkItemId: null })
    expect((await linksOf(stayId)).at(-1)).toMatchObject({
      lastWriteError: 'rejected',
    })

    const retried = await writeBackLinks(deps(source, minutesAfter(NOW, 10)))
    expect(retried.counts).toMatchObject({ written: 1 })
    expect((await linksOf(stayId)).at(-1)).toMatchObject({
      writeAttempts: 1,
      hasUrl: false,
    })
    expect(source.writtenLinks().map((w) => w.created)).toEqual([true, true])
  })

  test('nothing is written while the cut-over date is empty, or for arrivals before it', async () => {
    const source = fakeSource()
    await bookedStay(source)
    const shadow = await writeBackLinks(deps(source, NOW, null))
    expect(shadow.counts).toMatchObject({ pending: 1, notEligible: 1 })
    expect(source.calls()).toEqual([])

    const before = await writeBackLinks(deps(source, NOW, '2027-02-01'))
    expect(before.counts).toMatchObject({ notEligible: 1, written: 0 })
    expect(source.calls()).toEqual([])
  })

  test('a stay whose links another transaction holds is skipped; the others are written', async () => {
    const source = fakeSource()
    const locked = await bookedStay(source)
    const free = await bookedStay(source)
    let release: () => void = () => undefined
    let held: () => void = () => undefined
    const isHeld = new Promise<void>((resolve) => {
      held = resolve
    })
    const holder = db.transaction(async (tx) => {
      await lockStayLinks(tx, locked.stayId)
      held()
      await new Promise<void>((resolve) => {
        release = resolve
      })
    })
    await isHeld

    const result = await writeBackLinks(deps(source))
    release()
    await holder

    expect(result.counts).toMatchObject({ written: 1, skippedLocked: 1 })
    expect(result.unjudgedStayIds).toEqual([locked.stayId])
    expect(await onlyLink(locked.stayId)).toMatchObject({ writtenAt: null })
    expect(await onlyLink(free.stayId)).toMatchObject({ writtenAt: NOW })
  })

  test.each(['rate_limited', 'unauthorized'] as const)(
    'the run stops at the first %s failure; the links after it wait for the next run',
    async (kind) => {
      const source = fakeSource()
      const first = await bookedStay(source)
      const second = await bookedStay(source)
      source.failNext('writeGuestLink', { kind, detail: 'x' })

      const result = await writeBackLinks(deps(source))

      expect(result.counts).toMatchObject({ pending: 2, failed: 1, written: 0 })
      expect(result.stopped).toEqual({ reason: kind, notAttempted: 1 })
      expect(result.unjudgedStayIds).toEqual([second.stayId])
      expect(methods(source)).toEqual(['writeGuestLink'])
      expect(await onlyLink(first.stayId)).toMatchObject({ writeAttempts: 1 })
      expect(await onlyLink(second.stayId)).toMatchObject({
        writeAttempts: 0,
      })
    },
  )

  test('one network failure does not stop the run', async () => {
    const source = fakeSource()
    const first = await bookedStay(source)
    await bookedStay(source)
    source.failNext('writeGuestLink', { kind: 'network', detail: 'timeout' })

    const result = await writeBackLinks(deps(source))

    expect(result.counts).toMatchObject({ failed: 1, written: 1 })
    expect(result.stopped).toBeUndefined()
    expect(await onlyLink(first.stayId)).toMatchObject({
      writeAttempts: 1,
      lastWriteError: 'network',
    })
  })

  test('the run stops after three network failures in a row; a success in between resets the count', async () => {
    const source = fakeSource()
    const stays = [
      await bookedStay(source),
      await bookedStay(source),
      await bookedStay(source),
      await bookedStay(source),
      await bookedStay(source),
    ]
    const timeout = { kind: 'network', detail: 'timeout' } as const
    const failing = new Set([
      stays[0].bookingId,
      stays[2].bookingId,
      stays[3].bookingId,
      stays[4].bookingId,
    ])
    const writer = {
      getBooking: source.getBooking,
      writeGuestLink: async (
        input: Parameters<FakeBookingSource['writeGuestLink']>[0],
      ) =>
        failing.has(input.bookingId)
          ? ({ ok: false, error: timeout } as const)
          : source.writeGuestLink(input),
    }

    const result = await writeBackLinks({ ...deps(source), source: writer })

    // fail, write, fail, fail, fail: the stop comes after the third failure in a row, with nothing left.
    expect(result.counts).toMatchObject({ failed: 4, written: 1 })
    expect(result.stopped).toEqual({ reason: 'network', notAttempted: 0 })
  })

  test('a link that always times out does not hold back the links behind it; its alert comes after its tries', async () => {
    const source = fakeSource()
    const stuck = await bookedStay(source)
    const healthy = await bookedStay(source)
    const writer = {
      getBooking: source.getBooking,
      writeGuestLink: async (
        input: Parameters<FakeBookingSource['writeGuestLink']>[0],
      ) =>
        input.bookingId === stuck.bookingId
          ? ({
              ok: false,
              error: { kind: 'network', detail: 'timeout' },
            } as const)
          : source.writeGuestLink(input),
    }
    const run = (minutes: number) =>
      writeBackLinks({
        ...deps(source, minutesAfter(NOW, minutes)),
        source: writer,
      })

    const first = await run(0)
    const second = await run(5)
    const third = await run(10)

    expect(first.stopped).toBeUndefined()
    expect(await onlyLink(healthy.stayId)).toMatchObject({ writtenAt: NOW })
    expect(first.failures).toEqual([])
    expect(second.failures).toEqual([])
    expect(third.failures.map((f) => f.stayId)).toEqual([stuck.stayId])
    expect(await onlyLink(stuck.stayId)).toMatchObject({
      writeAttempts: 3,
      lastWriteError: 'network',
    })
  })

  test('the least recently tried links go first, so links stuck on timeouts cannot starve a fresh one', async () => {
    const source = fakeSource()
    const stuck = [
      await bookedStay(source),
      await bookedStay(source),
      await bookedStay(source),
    ]
    const stuckIds = new Set(stuck.map((s) => s.bookingId))
    const fresh = await bookedStay(source)
    const writer = {
      getBooking: source.getBooking,
      writeGuestLink: async (
        input: Parameters<FakeBookingSource['writeGuestLink']>[0],
      ) =>
        stuckIds.has(input.bookingId)
          ? ({
              ok: false,
              error: { kind: 'network', detail: 'timeout' },
            } as const)
          : source.writeGuestLink(input),
    }

    const first = await writeBackLinks({ ...deps(source), source: writer })
    expect(first.stopped).toEqual({ reason: 'network', notAttempted: 1 })
    expect(first.unjudgedStayIds).toEqual([fresh.stayId])

    const later = minutesAfter(NOW, 5)
    const second = await writeBackLinks({
      ...deps(source, later),
      source: writer,
    })
    expect(second.counts).toMatchObject({ written: 1 })
    expect(await onlyLink(fresh.stayId)).toMatchObject({ writtenAt: later })
  })

  test('a rejected write does not stop the run', async () => {
    const source = fakeSource()
    await bookedStay(source)
    await bookedStay(source)
    source.failNext('writeGuestLink', { kind: 'rejected', detail: 'x' })

    const result = await writeBackLinks(deps(source))

    expect(result.counts).toMatchObject({ failed: 1, written: 1 })
    expect(result.stopped).toBeUndefined()
  })

  test('the run stops at its deadline; the rest wait for the next run', async () => {
    const source = fakeSource()
    await bookedStay(source)
    const late = await bookedStay(source)
    const ticks = [0, 0, 130_000]
    const clock = () => ticks.shift() ?? 130_000

    const result = await writeBackLinks({ ...deps(source), clock })

    expect(result.counts).toMatchObject({ written: 1 })
    expect(result.stopped).toEqual({ reason: 'deadline', notAttempted: 1 })
    expect(result.unjudgedStayIds).toEqual([late.stayId])
  })

  test('a full list says links may be left beyond the limit; a shorter one does not', async () => {
    const source = fakeSource()
    await bookedStay(source)
    await bookedStay(source)

    const full = await writeBackLinks({ ...deps(source), limit: 1 })
    const short = await writeBackLinks(deps(source, minutesAfter(NOW, 5)))

    expect(full.listFull).toBe(true)
    expect(full.unjudgedStayIds).toEqual([])
    expect(short.listFull).toBe(false)
  })

  test('logs never hold the token or the link', async () => {
    const source = fakeSource()
    await bookedStay(source)
    source.failNext('writeGuestLink', { kind: 'rejected', detail: 'no' })
    const logs = await captureLogs(async () => {
      await writeBackLinks(deps(source))
      await writeBackLinks(deps(source, minutesAfter(NOW, 5)))
    })
    const written = source.writtenLinks().at(0)
    const token = written?.url.split('/s/')[1] ?? 'missing'
    expect(logs).toContain('guest_link_write')
    expect(logs).not.toContain(token)
    expect(logs).not.toContain(ORIGIN)
  })
})

describe('optional direct delivery of the initial check-in link', () => {
  const direct = (
    source: FakeBookingSource,
    now = NOW,
    origin = ORIGIN,
  ): WriteBackLinksDeps => ({
    ...deps(source, now),
    chat: { propertyId: SETTINGS.propertyId, origin },
  })
  test.each(['airbnb', 'booking', 'vrbo'] as const)(
    'one eligible link per %s booking',
    async (channel) => {
      const source = fakeSource()
      const { bookingId } = await bookedStay(source, { channel })
      expect((await writeBackLinks(direct(source))).counts.written).toBe(1)
      await writeBackLinks(direct(source))
      expect(source.calls()).toHaveLength(1)
      expect(source.linkMessages()).toEqual([bookingId])
      expect(source.calls()[0]?.arg).toMatchObject({
        bookingId,
        chat: {
          propertyId: SETTINGS.propertyId,
          channel,
          roomId: 761494,
          arrival: '2027-01-10',
          departure: '2027-01-12',
        },
      })
    },
  )
  test('a direct booking keeps its info item and needs a manual handover', async () => {
    const source = fakeSource()
    await bookedStay(source, { channel: 'direct' })
    expect((await writeBackLinks(direct(source))).counts.written).toBe(1)
    expect(source.calls()[0]?.arg).not.toHaveProperty('chat')
  })
  test('no message in the grace period, after a no-show or when the link host changed', async () => {
    const source = fakeSource()
    await bookedStay(source, { subStatus: 'noShow' })
    await bookedStay(source)
    await writeBackLinks(direct(source, NOW, 'https://different.example.test'))
    await writeBackLinks(direct(source, new Date('2027-01-12T15:00:00Z')))
    expect(source.calls()).toHaveLength(0)
  })
  test('the cutover and a cancellation both stop delivery', async () => {
    const source = fakeSource()
    const { bookingId } = await bookedStay(source)
    const d = direct(source)
    await writeBackLinks({ ...d, settings: { ...d.settings, cutoverOn: null } })
    await writeBackLinks({
      ...d,
      settings: { ...d.settings, cutoverOn: '2027-01-11' },
    })
    await applyBooking(
      snapshot({ bookingId, status: 'cancelled', modifiedAt: NOW }),
      'webhook',
      applyDeps(),
    )
    await writeBackLinks(d)
    expect(source.calls()).toHaveLength(0)
  })
})
