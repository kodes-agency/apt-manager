// The time-based alert checks against a real Postgres: runs at chosen instants around each due point, with the stored
// alert rows checked after each run (raise when due, resolve when the cause is gone, the ЕСТИ reminder across DST).
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { recordDelivery } from '#/modules/alerts'
import {
  captureLogs,
  completeCheckIn,
  db,
  insertStay,
  updateStay,
} from './access-flows.test-support'
import {
  addConfirmedGuest,
  addUnreadableGuest,
  insertLink,
  insertRegistration,
  openLink,
  openRows,
  raiseDeps,
  raiseDirect,
  resetAlertTables,
  setGuestCounts,
  writeRawState,
} from './alert-flows.test-support'
import {
  jobLastSuccessKey,
  recordJobSuccess,
  runAlertChecks,
} from './run-alert-checks'
import type { RunAlertChecksDeps } from './run-alert-checks'

const SETTINGS = {
  linkUnopenedHours: 48,
  checkinMissingHours: 24,
  checkinMissingUrgentHours: 3,
  lateBookingDelayMinutes: 60,
  estiReminderTime: '20:00',
  monitorGraceMinutes: 20,
} as const

function deps(
  now: Date,
  over: Partial<RunAlertChecksDeps> = {},
): RunAlertChecksDeps {
  return {
    ...raiseDeps(now),
    settings: SETTINGS,
    stayTimes: { checkInTime: '15:00', checkOutTime: '11:00' },
    ...over,
  }
}

const at = (iso: string): Date => new Date(iso)
const run = (now: Date, over: Partial<RunAlertChecksDeps> = {}) =>
  runAlertChecks(deps(now, over))
const openKinds = async (): Promise<readonly string[]> =>
  (await openRows()).map((r) => r.kind).sort()

beforeEach(resetAlertTables)
afterAll(async () => {
  await resetAlertTables()
  await db.$client.end()
})

// Check-in 2027-01-10 15:00 Sofia = 13:00Z.
describe('link not opened and check-in missing', () => {
  test('link not opened fires 48 h before check-in and resolves once the guest opens it', async () => {
    const stay = await insertStay()
    const link = await insertLink(stay.id, {
      writtenAt: at('2027-01-05T10:00:00Z'),
    })

    await run(at('2027-01-08T12:59:00Z'))
    expect(await openKinds()).toEqual([])

    await run(at('2027-01-08T13:00:00Z'))
    expect(await openKinds()).toEqual(['link_not_opened'])

    await openLink(link, at('2027-01-08T14:00:00Z'))
    await run(at('2027-01-08T14:05:00Z'))
    expect(await openKinds()).toEqual([])
  })

  test('a late booking waits the delay after the link was written', async () => {
    const stay = await insertStay()
    await insertLink(stay.id, { writtenAt: at('2027-01-09T20:00:00Z') })

    await run(at('2027-01-09T20:59:00Z'))
    expect(await openKinds()).toEqual([])

    await run(at('2027-01-09T21:00:00Z'))
    expect(await openKinds()).toEqual(['checkin_missing', 'link_not_opened'])
  })

  test('check-in missing: email at 24 h, urgent on the arrival day at 3 h; completing resolves both', async () => {
    const stay = await insertStay()
    const link = await insertLink(stay.id, {
      writtenAt: at('2027-01-05T10:00:00Z'),
    })
    await openLink(link, at('2027-01-05T11:00:00Z'))

    await run(at('2027-01-09T13:00:00Z'))
    expect(await openRows()).toEqual([
      expect.objectContaining({ kind: 'checkin_missing', severity: 'normal' }),
    ])

    await run(at('2027-01-10T10:00:00Z'))
    expect(await openRows()).toEqual([
      expect.objectContaining({ kind: 'checkin_missing' }),
      expect.objectContaining({
        kind: 'checkin_missing_arrival_day',
        severity: 'urgent',
        repeats: 1,
      }),
    ])

    await completeCheckIn(stay.id, at('2027-01-10T10:30:00Z'))
    await run(at('2027-01-10T10:35:00Z'))
    expect(await openKinds()).toEqual([])
  })

  test('a cancelled stay, or one without check-in time, raises nothing', async () => {
    const cancelled = await insertStay()
    await insertLink(cancelled.id, { writtenAt: at('2027-01-05T10:00:00Z') })
    await updateStay(cancelled.id, { status: 'cancelled' })
    await run(at('2027-01-10T12:00:00Z'))
    expect(await openKinds()).toEqual([])

    const timeless = await insertStay({ arrivalOn: '2027-01-10' })
    await insertLink(timeless.id, { writtenAt: at('2027-01-05T10:00:00Z') })
    await run(at('2027-01-10T12:00:00Z'), {
      stayTimes: { checkInTime: null, checkOutTime: null },
    })
    expect(await openKinds()).toEqual([])
  })

  test('a stay whose check-in time is no longer known keeps its open arrival alerts (A5b)', async () => {
    const stay = await insertStay()
    await run(at('2027-01-10T10:00:00Z'))
    expect(await openKinds()).toEqual(['checkin_missing_arrival_day'])

    await run(at('2027-01-10T10:05:00Z'), {
      stayTimes: { checkInTime: null, checkOutTime: null },
    })

    expect((await openRows()).map((r) => r.dedupeKey)).toEqual([
      `checkin_missing_arrival_day:${stay.id}`,
    ])
  })
})

describe('one stay that cannot be checked (A5a)', () => {
  test('keeps its own alerts open, the other stays and job health are still checked', async () => {
    const broken = await insertStay()
    const fine = await insertStay()
    await recordJobSuccess(db, 'daily-checks', at('2027-01-08T00:00:00Z'))
    await run(at('2027-01-10T10:00:00Z'), { jobs: [] })
    expect((await openRows()).map((r) => r.dedupeKey).sort()).toEqual(
      [
        `checkin_missing_arrival_day:${broken.id}`,
        `checkin_missing_arrival_day:${fine.id}`,
      ].sort(),
    )
    await completeCheckIn(broken.id, at('2027-01-10T10:30:00Z'))
    await completeCheckIn(fine.id, at('2027-01-10T10:30:00Z'))
    await addUnreadableGuest(broken.id)

    const logs = await captureLogs(async () => {
      await run(at('2027-01-10T18:05:00Z'), { jobs: ['daily-checks'] })
    })

    const keys = (await openRows()).map((r) => r.dedupeKey)
    expect(keys).toContain(`checkin_missing_arrival_day:${broken.id}`)
    expect(keys).not.toContain(`checkin_missing_arrival_day:${fine.id}`)
    expect(keys).toContain('job_stale:daily-checks')
    expect(logs).toContain('"event":"alert_check_stay_failed"')
    expect(logs).toContain(broken.id)
  })
})

describe('the ЕСТИ reminder at 20:00 Sofia on the arrival day', () => {
  const estiKinds = async (): Promise<readonly string[]> =>
    (await openKinds()).filter((k) => k === 'esti_reminder')

  test('on the day summer time starts (20:00 EEST = 17:00Z)', async () => {
    await insertStay({ arrivalOn: '2027-03-28', departureOn: '2027-03-30' })

    await run(at('2027-03-27T18:00:00Z')) // the evening before
    await run(at('2027-03-28T16:59:00Z'))
    expect(await estiKinds()).toEqual([])

    await run(at('2027-03-28T17:00:00Z'))
    expect(await estiKinds()).toEqual(['esti_reminder'])
  })

  test('on the day summer time ends (20:00 EET = 18:00Z)', async () => {
    await insertStay({ arrivalOn: '2026-10-25', departureOn: '2026-10-27' })

    await run(at('2026-10-25T17:59:00Z'))
    expect(await estiKinds()).toEqual([])

    await run(at('2026-10-25T18:00:00Z'))
    expect(await estiKinds()).toEqual(['esti_reminder'])
    // Still reported the next day while the guests are not submitted.
    await run(at('2026-10-26T09:00:00Z'))
    expect(await estiKinds()).toEqual(['esti_reminder'])
  })

  test('counts confirmed guests that no row was planned for yet, until they are submitted (L1)', async () => {
    const stay = await insertStay({
      arrivalOn: '2027-03-28',
      departureOn: '2027-03-30',
    })
    await setGuestCounts(stay.id, 1)
    const guest = await addConfirmedGuest(stay.id)

    await run(at('2027-03-28T17:30:00Z'))
    const reminder = (await openRows()).find((r) => r.kind === 'esti_reminder')
    expect(reminder?.body).toContain('1 guest not in a submitted batch')

    await insertRegistration(stay.id, guest, 'submitted')
    await run(at('2027-03-28T17:35:00Z'))
    expect(await estiKinds()).toEqual([])
  })

  test('a guest with a pending row still counts after an earlier row was submitted', async () => {
    const stay = await insertStay({
      arrivalOn: '2027-03-28',
      departureOn: '2027-03-30',
    })
    await setGuestCounts(stay.id, 1)
    const guest = await addConfirmedGuest(stay.id)
    await insertRegistration(stay.id, guest, 'submitted')
    await insertRegistration(stay.id, guest, 'pending')

    await run(at('2027-03-28T17:30:00Z'))

    expect(await estiKinds()).toEqual(['esti_reminder'])
  })

  test('a stay with no guests to register gets no reminder', async () => {
    const stay = await insertStay({
      arrivalOn: '2027-03-28',
      departureOn: '2027-03-30',
    })
    await setGuestCounts(stay.id, 0)

    await run(at('2027-03-28T17:30:00Z'))

    expect(await estiKinds()).toEqual([])
  })
})

describe('job health', () => {
  const T = at('2027-01-01T01:30:00Z')
  const minutesAfter = (m: number): Date => new Date(T.getTime() + m * 60_000)

  test('a daily job older than a day plus the grace is stale until it succeeds again', async () => {
    await recordJobSuccess(db, 'daily-checks', T)

    await run(minutesAfter(24 * 60 + 20))
    expect(await openKinds()).toEqual([])

    await run(minutesAfter(24 * 60 + 21))
    expect(await openRows()).toEqual([
      expect.objectContaining({
        kind: 'job_stale',
        dedupeKey: 'job_stale:daily-checks',
      }),
    ])

    await recordJobSuccess(db, 'daily-checks', minutesAfter(24 * 60 + 25))
    await run(minutesAfter(24 * 60 + 30))
    expect(await openKinds()).toEqual([])
  })

  test('a job that never recorded a success is not judged', async () => {
    await run(T, { jobs: ['pull-bookings'] })
    expect(await openKinds()).toEqual([])
  })

  test('with watchSince, a job that never recorded a success is judged from that time (A12)', async () => {
    await run(T, { jobs: ['pull-bookings'], watchSince: minutesAfter(-35) })
    expect(await openKinds()).toEqual([])

    await run(T, { jobs: ['pull-bookings'], watchSince: minutesAfter(-36) })
    expect(await openRows()).toEqual([
      expect.objectContaining({
        dedupeKey: 'job_stale:pull-bookings',
        body: expect.stringContaining('36 minutes') as unknown,
      }),
    ])
  })

  test('an unreadable last success counts as stale', async () => {
    await writeRawState(jobLastSuccessKey('pull-bookings'), { at: 'garbage' })

    await run(T, { jobs: ['pull-bookings'], watchSince: minutesAfter(-5) })

    expect(await openKinds()).toEqual(['job_stale'])
  })
})

describe("a departed stay's event alerts (final admin review ADM-1)", () => {
  test('the run resolves a "code not working" alert once the stay has departed', async () => {
    const stay = await insertStay({
      arrivalOn: '2027-01-06',
      departureOn: '2027-01-09',
    })
    const raised = await raiseDirect(
      {
        kind: 'code_not_working',
        stay: {
          id: stay.id,
          beds24BookingId: stay.bookingId,
          apartmentCode: 'A10',
          arrivalOn: '2027-01-06',
          departureOn: '2027-01-09',
        },
      },
      at('2027-01-07T10:00:00Z'),
    )
    // Delivered (review WR-2: the departure clean-up closes only an alert a channel has delivered).
    await recordDelivery(
      db,
      raised.id,
      [{ channel: 'telegram', error: null }],
      at('2027-01-07T10:00:00Z'),
    )
    expect(await openKinds()).toEqual(['code_not_working'])

    await run(at('2027-01-08T10:00:00Z'))
    expect(await openKinds()).toContain('code_not_working')

    const result = await run(at('2027-01-10T10:00:00Z'))
    expect(await openKinds()).not.toContain('code_not_working')
    expect(result.departedStayEvents).toBe(1)
  })
})
