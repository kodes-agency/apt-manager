// The 15-minute Beds24 pull job against a real Postgres and the fake booking source: `sync_failing` raised on a
// failed pull and resolved by the next good one, owner facts turned into alerts, `last_success` only when it worked.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { lockStayLinks } from '#/modules/guest-links'
import { captureLogs, db } from '../access-flows.test-support'
import { alertRows, openRows } from '../alert-flows.test-support'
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

beforeEach(resetJobTables)
afterAll(async () => {
  await resetJobTables()
  await db.$client.end()
})

describe('the pull job', () => {
  test('a failed pull raises sync_failing and records no success; the next good pull resolves it', async () => {
    const booking = bookingSnapshot()
    const first = testServices(NOW)
    first.source.seed(booking)
    first.source.failNext('listChanged', {
      kind: 'network',
      detail: 'fake network down',
    })

    expect(await pullJob(first.services)).toBe('failed')
    expect((await openRows()).map((r) => r.kind)).toEqual(['sync_failing'])
    expect(await lastSuccess('pull-bookings')).toBeNull()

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

  test('a booking that does not map raises sync_failing and records no success, yet the readable bookings are applied (L4-01)', async () => {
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
    expect(await lastSuccess('pull-bookings')).toBeNull()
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

  test('one stay whose lock is held over 5 s is skipped: no sync_failing, the pull counts (D6)', async () => {
    const booking = bookingSnapshot()
    const first = testServices(NOW)
    first.source.seed(booking)
    expect(await pullJob(first.services)).toBe('ok')
    const stayId = await stayIdOfBooking(booking.bookingId)
    if (stayId === null) throw new Error('no stay')

    const second = testServices(LATER)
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
