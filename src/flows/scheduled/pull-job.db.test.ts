// The 15-minute Beds24 pull job against a real Postgres and the fake booking source: `sync_failing` raised on a
// failed pull and resolved by the next good one, owner facts turned into alerts, `last_success` only when it worked.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { lockStayLinks } from '#/modules/guest-links/index.server'
import { captureLogs, db } from '../access-flows.test-support'
import { alertRows, openRows } from '../alert-flows.test-support'
import { SHORT_LOCK_WAIT_MS } from '../beds24-flows.test-support'
import { recordJobSuccess } from '../run-alert-checks'
import {
  bookingSnapshot,
  lastSuccess,
  resetJobTables,
  stayIdOfBooking,
  testServices,
} from './jobs.test-support'
import { pullJob, runPullJob } from './pull-job'

const NOW = new Date('2027-01-03T10:00:00Z')
const LATER = new Date('2027-01-03T10:15:00Z')
const minutesBefore = (at: Date, minutes: number): Date =>
  new Date(at.getTime() - minutes * 60_000)
/** A pull that last succeeded long enough ago that one more failure means pulls keep failing. */
const afterLongGap = (): Promise<void> =>
  recordJobSuccess(db, 'pull-bookings', minutesBefore(NOW, 45))

beforeEach(resetJobTables)
afterAll(async () => {
  await resetJobTables()
  await db.$client.end()
})

describe('the pull job', () => {
  test('a failed pull raises sync_failing and records no success; the next good pull resolves it', async () => {
    await afterLongGap()
    const booking = bookingSnapshot()
    const first = testServices(NOW)
    first.source.seed(booking)
    first.source.failNext('listChanged', {
      kind: 'network',
      detail: 'fake network down',
    })

    expect(await pullJob(first.services)).toBe('failed')
    expect((await openRows()).map((r) => r.kind)).toEqual(['sync_failing'])
    expect(await lastSuccess('pull-bookings')).toBe(
      minutesBefore(NOW, 45).toISOString(),
    )

    const second = testServices(LATER)
    second.source.seed(booking)
    const outcome = await runPullJob(second.services)

    expect(outcome.status).toBe('done')
    expect(await openRows()).toEqual([])
    expect((await alertRows()).map((r) => [r.kind, r.resolved])).toEqual([
      ['sync_failing', true],
    ])
    expect(await stayIdOfBooking(booking.bookingId)).not.toBeNull()
    expect(await lastSuccess('pull-bookings')).toBe(LATER.toISOString())
  })

  test('the alert names the Beds24 error kind', async () => {
    await afterLongGap()
    const t = testServices(NOW)
    t.source.failNext('listChanged', {
      kind: 'rate_limited',
      detail: 'fake 429',
    })

    await pullJob(t.services)

    expect((await openRows()).map((r) => r.body)).toEqual([
      expect.stringMatching(/Cause: Beds24 is limiting the calls/),
    ])
  })

  test('a refused token opens its own urgent "renew the token" alert beside an open one, and a good pull resolves both', async () => {
    await afterLongGap()
    const blip = testServices(NOW)
    blip.source.failNext('listChanged', { kind: 'network', detail: 'down' })
    await pullJob(blip.services)
    const refused = testServices(NOW)
    refused.source.failNext('listChanged', {
      kind: 'unauthorized',
      detail: 'token refused',
    })
    await pullJob(refused.services)

    const open = await openRows()
    expect(open.map((r) => r.dedupeKey).sort()).toEqual([
      'sync_failing:beds24:pull',
      'sync_failing:beds24:pull:unauthorized',
    ])
    const token = open.find((r) => r.dedupeKey.endsWith(':unauthorized'))
    expect(token?.severity).toBe('urgent')
    expect(token?.title).toMatch(/Beds24 token refused/)
    expect(token?.body).toMatch(/Renew the token/)

    await pullJob(testServices(LATER).services)
    expect(await openRows()).toEqual([])
  })

  test('a booking that does not map raises sync_failing and records no new success, yet the readable bookings are applied (L4-01)', async () => {
    await afterLongGap()
    const booking = bookingSnapshot()
    const t = testServices(NOW)
    t.source.seed(booking)
    t.source.seedInvalid({
      bookingId: 9_999_001,
      fields: ['arrival (invalid)'],
    })

    expect(await pullJob(t.services)).toBe('failed')

    expect(await stayIdOfBooking(booking.bookingId)).not.toBeNull()
    expect((await openRows()).map((r) => r.kind)).toEqual(['sync_failing'])
    expect(await lastSuccess('pull-bookings')).toBe(
      minutesBefore(NOW, 45).toISOString(),
    )
  })

  describe('sync_failing waits until pulls keep failing', () => {
    const failPull = async (at: Date): Promise<string> => {
      const t = testServices(at)
      t.source.failNext('listChanged', { kind: 'network', detail: 'down' })
      return pullJob(t.services)
    }

    test('one failed pull after a recent success raises nothing, and the next good pull leaves no trace', async () => {
      await recordJobSuccess(db, 'pull-bookings', minutesBefore(NOW, 15))

      expect(await failPull(NOW)).toBe('failed')
      expect(await openRows()).toEqual([])
      expect(await alertRows()).toEqual([])

      expect(await pullJob(testServices(LATER).services)).toBe('ok')
      expect(await alertRows()).toEqual([])
    })

    test('a second failed pull, 30 minutes after the last success, raises it', async () => {
      await recordJobSuccess(db, 'pull-bookings', minutesBefore(NOW, 15))
      await failPull(NOW)
      expect(await openRows()).toEqual([])

      await failPull(LATER)
      expect((await openRows()).map((r) => r.kind)).toEqual(['sync_failing'])
    })

    test('with no success on record the clock starts at the first failure', async () => {
      await failPull(NOW)
      await failPull(LATER)
      expect(await openRows()).toEqual([])

      await failPull(new Date('2027-01-03T10:30:00Z'))
      expect((await openRows()).map((r) => r.kind)).toEqual(['sync_failing'])
    })
  })

  test('owner facts: the unassigned stay alerts at once; ignored bookings are logged (their alert is derived later)', async () => {
    const t = testServices(NOW)
    t.source.seed(bookingSnapshot({ roomId: 4242 }))
    t.source.seed(bookingSnapshot({ roomId: 761531 }))
    t.source.seed(bookingSnapshot({ propertyId: 1 }))

    let status: string | undefined
    const logs = await captureLogs(async () => {
      status = await pullJob(t.services)
    })

    expect(status).toBe('ok')
    const open = await openRows()
    expect(open.map((r) => r.kind)).toEqual(['stay_unassigned'])
    // `booking_ignored` comes from the recorded events on the next alert-check run (ignored-booking-alerts).
    expect(logs).toMatch(/beds24_booking_ignored.*"reason":"unknown_room"/)
    expect(logs).toMatch(/beds24_booking_ignored.*"reason":"other_property"/)
  })

  test('one stay whose lock is held past the lock wait is skipped: no sync_failing, the pull counts (D6)', async () => {
    const booking = bookingSnapshot()
    const first = testServices(NOW)
    first.source.seed(booking)
    expect(await pullJob(first.services)).toBe('ok')
    const stayId = await stayIdOfBooking(booking.bookingId)
    if (stayId === null) throw new Error('no stay')

    const second = testServices(LATER, { lockWaitMs: SHORT_LOCK_WAIT_MS })
    second.source.seed({
      ...booking,
      modifiedAt: new Date('2027-01-03T10:05:00Z'),
      numAdult: 3,
    })
    let release: () => void = () => undefined
    let held: () => void = () => undefined
    const isHeld = new Promise<void>((resolve) => {
      held = resolve
    })
    const holder = db.transaction(async (tx) => {
      await lockStayLinks(tx, stayId)
      held()
      await new Promise<void>((resolve) => {
        release = resolve
      })
    })
    await isHeld
    const status = await pullJob(second.services)
    release()
    await holder

    expect(status).toBe('ok')
    expect(await openRows()).toEqual([])
    expect(await lastSuccess('pull-bookings')).toBe(LATER.toISOString())
  }, 20_000)

  test('without the Beds24 refresh token the pull is skipped and logged', async () => {
    const t = testServices(NOW, { bookingSource: null })
    let status: string | undefined
    const logs = await captureLogs(async () => {
      status = await pullJob(t.services)
    })
    expect(status).toBe('skipped')
    expect(logs).toMatch(/integration_not_configured.*"integration":"beds24"/)
    expect(await lastSuccess('pull-bookings')).toBeNull()
  })

  test('in production a missing Beds24 token fails the pull, with its own log event', async () => {
    const t = testServices(NOW, { bookingSource: null, isProduction: true })
    let status: string | undefined
    const logs = await captureLogs(async () => {
      status = await pullJob(t.services)
    })
    expect(status).toBe('failed')
    expect(logs).toMatch(/required_integration_missing.*"integration":"beds24"/)
    expect(await lastSuccess('pull-bookings')).toBeNull()
  })
})
