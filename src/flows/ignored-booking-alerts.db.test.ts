// The "booking ignored" owner alerts (review wave 4, B4) against a real Postgres: derived from the recorded Beds24
// events on every alert-check run, so they survive a failed pull or a lost webhook answer, and resolve once the
// booking is applied normally.
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { applyBooking } from './apply-booking'
import {
  NOW,
  SETTINGS,
  applyDeps,
  at,
  cipher,
  db,
  minutesAfter,
  newBookingId,
  resetTables,
  snapshot,
  stayOf,
} from './beds24-flows.test-support'
import { raiseIgnoredBookingAlerts } from './ignored-booking-alerts'
import type { RaiseAlertsDeps } from './raise-alerts'
import { runAlertChecks } from './run-alert-checks'

beforeEach(async () => {
  await resetTables()
  await db.execute(sql`truncate alert cascade`)
})
afterAll(async () => {
  await resetTables()
  await db.execute(sql`truncate alert cascade`)
  await db.$client.end()
})

const RUN = at('2027-01-03T10:05:00Z')
const raise: RaiseAlertsDeps = {
  db,
  cipher,
  now: () => RUN,
  adminOrigin: 'https://admin.example.test',
  linkFailureUrgentHours: 72,
}
const T1 = at('2027-01-01T10:00:00Z')
const T2 = at('2027-01-01T11:00:00Z')

async function openAlerts(): Promise<
  ReadonlyArray<{ readonly dedupeKey: string; readonly body: string }>
> {
  const result = await db.execute(
    sql`select dedupe_key, body from alert where kind = 'booking_ignored' and resolved_at is null order by dedupe_key`,
  )
  return result.rows.map((row) => ({
    dedupeKey: String(row.dedupe_key),
    body: String(row.body),
  }))
}

describe('raiseIgnoredBookingAlerts', () => {
  test('an unknown room and another property raise one alert per booking, once', async () => {
    const room = newBookingId()
    const other = newBookingId()
    await applyBooking(
      snapshot({ bookingId: room, roomId: 1 }),
      'pull',
      applyDeps(),
    )
    await applyBooking(
      snapshot({ bookingId: other, propertyId: 1 }),
      'webhook',
      applyDeps(),
    )
    // A later delivery is already recorded and carries no fact: the alert does not depend on it.
    await applyBooking(
      snapshot({ bookingId: room, roomId: 1 }),
      'webhook',
      applyDeps(),
    )

    await raiseIgnoredBookingAlerts(raise)
    await raiseIgnoredBookingAlerts(raise)

    expect((await openAlerts()).map((a) => a.dedupeKey)).toEqual(
      [`booking_ignored:${room}`, `booking_ignored:${other}`].sort(),
    )
  })

  test('a stay that turned into an owner block alerts; a block that never was a stay does not', async () => {
    const stayed = newBookingId()
    const blockOnly = newBookingId()
    await applyBooking(
      snapshot({ bookingId: stayed, modifiedAt: T1 }),
      'webhook',
      applyDeps(),
    )
    await applyBooking(
      snapshot({ bookingId: stayed, modifiedAt: T2, status: 'black' }),
      'webhook',
      applyDeps(),
    )
    await applyBooking(
      snapshot({ bookingId: blockOnly, status: 'black' }),
      'webhook',
      applyDeps(),
    )

    await raiseIgnoredBookingAlerts(raise)

    const alerts = await openAlerts()
    expect(alerts.map((a) => a.dedupeKey)).toEqual([
      `booking_ignored:${stayed}`,
    ])
    expect(alerts[0]?.body).toContain('owner block')
  })

  test('the alert resolves once the booking is applied normally', async () => {
    const bookingId = newBookingId()
    await applyBooking(
      snapshot({ bookingId, roomId: 1, modifiedAt: T1 }),
      'pull',
      applyDeps(),
    )
    await raiseIgnoredBookingAlerts(raise)
    expect(await openAlerts()).toHaveLength(1)

    // The booking moved into A10 in Beds24.
    await applyBooking(
      snapshot({
        bookingId,
        roomId: SETTINGS.rooms.apartments[0]?.beds24RoomId,
        modifiedAt: T2,
      }),
      'pull',
      applyDeps(),
    )
    await raiseIgnoredBookingAlerts(raise)

    expect(await openAlerts()).toEqual([])
  })

  test('a change dated in the future alerts until a later normal change applies (D3)', async () => {
    const bookingId = newBookingId()
    await applyBooking(
      snapshot({ bookingId, modifiedAt: minutesAfter(NOW, -60) }),
      'webhook',
      applyDeps(),
    )
    // Sofia time read as UTC: the cancellation looks 2 hours ahead and is not applied.
    const future = await applyBooking(
      snapshot({
        bookingId,
        modifiedAt: minutesAfter(NOW, 120),
        status: 'cancelled',
      }),
      'webhook',
      applyDeps(),
    )
    expect(future).toMatchObject({ kind: 'ignored', reason: 'future_time' })

    await raiseIgnoredBookingAlerts(raise)
    const alerts = await openAlerts()
    expect(alerts.map((a) => a.dedupeKey)).toEqual([
      `booking_ignored:${bookingId}`,
    ])
    expect(alerts[0]?.body).toContain('dated in the future')

    const later = minutesAfter(NOW, 10)
    await applyBooking(
      snapshot({ bookingId, modifiedAt: later, numAdult: 3 }),
      'webhook',
      applyDeps(later),
    )
    await raiseIgnoredBookingAlerts({ ...raise, now: () => later })
    expect(await openAlerts()).toEqual([])
  })

  test('a cancelled booking is not news: an unknown-room booking that is cancelled resolves its alert (D5)', async () => {
    const bookingId = newBookingId()
    await applyBooking(
      snapshot({ bookingId, roomId: 999_999, modifiedAt: T1 }),
      'webhook',
      applyDeps(),
    )
    await raiseIgnoredBookingAlerts(raise)
    expect(await openAlerts()).toHaveLength(1)

    const cancelled = await applyBooking(
      snapshot({
        bookingId,
        roomId: 999_999,
        status: 'cancelled',
        modifiedAt: T2,
      }),
      'webhook',
      applyDeps(),
    )
    await raiseIgnoredBookingAlerts(raise)

    expect(cancelled).toMatchObject({
      kind: 'ignored',
      reason: 'cancelled_before_seen',
    })
    expect(await openAlerts()).toEqual([])
  })

  test.each([
    ['another property', { propertyId: 1 }],
    ['an unknown room', { roomId: 999_999 }],
  ])(
    'a stay cancelled in Beds24 from %s is cancelled here, not ignored (D5)',
    async (_label, where) => {
      const bookingId = newBookingId()
      await applyBooking(
        snapshot({ bookingId, modifiedAt: T1 }),
        'webhook',
        applyDeps(),
      )
      const before = await stayOf(bookingId)

      const out = await applyBooking(
        snapshot({ bookingId, status: 'cancelled', modifiedAt: T2, ...where }),
        'webhook',
        applyDeps(),
      )
      await raiseIgnoredBookingAlerts(raise)

      expect(out).toMatchObject({ kind: 'applied', link: 'revoked' })
      expect(await stayOf(bookingId)).toMatchObject({
        status: 'cancelled',
        apartmentId: before?.apartmentId,
      })
      expect(await openAlerts()).toEqual([])
    },
  )

  test('runs as part of the 5-minute alert checks', async () => {
    const bookingId = newBookingId()
    await applyBooking(
      snapshot({ bookingId, propertyId: 1 }),
      'pull',
      applyDeps(NOW),
    )

    const result = await runAlertChecks({
      ...raise,
      linkWritesPossible: true,
      settings: {
        linkUnopenedHours: 48,
        checkinMissingHours: 24,
        checkinMissingUrgentHours: 3,
        lateBookingDelayMinutes: 60,
        estiReminderTime: '20:00',
        cutoverOn: null,
        monitorGraceMinutes: 20,
      },
      stayTimes: SETTINGS.stayTimes,
      jobs: [],
    })

    expect(result.ignoredBookings).toMatchObject({ created: 1 })
    expect(await openAlerts()).toHaveLength(1)
  })
})
