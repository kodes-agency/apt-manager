// The time-based alert checks against a real Postgres: runs at chosen instants around each due point, with the stored
// alert rows checked after each run (raise when due, resolve when the cause is gone, the ЕСТИ reminder across DST).
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { recordDelivery } from '#/modules/alerts/index.server'
import {
  A11_ID,
  captureLogs,
  completeCheckIn,
  db,
  insertPoint,
  insertStay,
  updateStay,
} from './access-flows.test-support'
import {
  addConfirmedGuest,
  addUnreadableGuest,
  fakeStayRef,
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
  // Before every arrival in these tests: the shadow week is over, so links are expected.
  cutoverOn: '2027-01-01',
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
    linkWritesPossible: true,
    ...over,
  }
}

const at = (iso: string): Date => new Date(iso)
const run = (now: Date, over: Partial<RunAlertChecksDeps> = {}) =>
  runAlertChecks(deps(now, over))
const openKinds = async (): Promise<readonly string[]> =>
  (await openRows()).map((r) => r.kind).sort()

// Every stay here is in A10, which has a door code point unless a test removes it.
beforeEach(async () => {
  await resetAlertTables()
  await insertPoint()
})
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

  test('a stay whose check-in time is no longer known keeps its open arrival alerts', async () => {
    const stay = await insertStay()
    await run(at('2027-01-10T10:00:00Z'))
    expect(await openKinds()).toEqual([
      'checkin_missing_arrival_day',
      'link_missing',
    ])

    await run(at('2027-01-10T10:05:00Z'), {
      stayTimes: { checkInTime: null, checkOutTime: null },
    })

    expect((await openRows()).map((r) => r.dedupeKey).sort()).toEqual(
      [
        `checkin_missing_arrival_day:${stay.id}`,
        `link_missing:${stay.id}`,
      ].sort(),
    )
  })
})

describe('one stay that cannot be checked', () => {
  test('keeps its own alerts open, the other stays and job health are still checked', async () => {
    const broken = await insertStay()
    const fine = await insertStay()
    await recordJobSuccess(db, 'daily-checks', at('2027-01-08T00:00:00Z'))
    await run(at('2027-01-10T10:00:00Z'), { jobs: [] })
    expect((await openRows()).map((r) => r.dedupeKey).sort()).toEqual(
      [
        `checkin_missing_arrival_day:${broken.id}`,
        `checkin_missing_arrival_day:${fine.id}`,
        `link_missing:${broken.id}`,
        `link_missing:${fine.id}`,
      ].sort(),
    )
    await completeCheckIn(broken.id, at('2027-01-10T10:30:00Z'))
    await completeCheckIn(fine.id, at('2027-01-10T10:30:00Z'))
    const guest = await addConfirmedGuest(broken.id)
    // An invalid timestamp breaks this stay's reminder check, unlike a damaged ID which is never read here.
    await db.execute(
      sql`update guest set created_at='infinity' where id=${guest}`,
    )

    const logs = await captureLogs(async () => {
      await run(at('2027-01-10T18:05:00Z'), { jobs: ['daily-checks'] })
    })

    const keys = (await openRows()).map((r) => r.dedupeKey)
    expect(keys).toContain(`checkin_missing_arrival_day:${broken.id}`)
    expect(keys).not.toContain(`checkin_missing_arrival_day:${fine.id}`)
    expect(keys).not.toContain(`link_missing:${fine.id}`)
    expect(keys).toContain(`link_missing:${broken.id}`)
    expect(keys).toContain('job_stale:daily-checks')
    expect(logs).toContain('"event":"alert_check_stay_failed"')
    expect(logs).toContain(broken.id)
  })
})

describe('the ЕСТИ reminder at 20:00 Sofia on the arrival day', () => {
  const estiKinds = async (): Promise<readonly string[]> =>
    (await openKinds()).filter((k) => k === 'esti_reminder')
  // Check-in after 20:00, so these tests are about the reminder time alone.
  const LATE_CHECK_IN = {
    stayTimes: { checkInTime: '22:00', checkOutTime: '11:00' },
  } as const

  test('on the day summer time starts (20:00 EEST = 17:00Z)', async () => {
    await insertStay({ arrivalOn: '2027-03-28', departureOn: '2027-03-30' })

    await run(at('2027-03-27T18:00:00Z'), LATE_CHECK_IN) // the evening before
    await run(at('2027-03-28T16:59:00Z'), LATE_CHECK_IN)
    expect(await estiKinds()).toEqual([])

    await run(at('2027-03-28T17:00:00Z'), LATE_CHECK_IN)
    expect(await estiKinds()).toEqual(['esti_reminder'])
  })

  test('on the day summer time ends (20:00 EET = 18:00Z)', async () => {
    await insertStay({ arrivalOn: '2026-10-25', departureOn: '2026-10-27' })

    await run(at('2026-10-25T17:59:00Z'), LATE_CHECK_IN)
    expect(await estiKinds()).toEqual([])

    await run(at('2026-10-25T18:00:00Z'), LATE_CHECK_IN)
    expect(await estiKinds()).toEqual(['esti_reminder'])
    // Still reported the next day while the guests are not submitted.
    await run(at('2026-10-26T09:00:00Z'), LATE_CHECK_IN)
    expect(await estiKinds()).toEqual(['esti_reminder'])
  })

  test('comes at check-in time when that is before the reminder time', async () => {
    const stay = await insertStay({
      arrivalOn: '2027-03-28',
      departureOn: '2027-03-30',
    })
    await setGuestCounts(stay.id, 1)
    const guest = await addConfirmedGuest(stay.id)

    // Check-in 15:00 EEST = 12:00Z; the reminder time 20:00 would be 17:00Z.
    await run(at('2027-03-28T11:55:00Z'))
    expect(await estiKinds()).toEqual([])

    await run(at('2027-03-28T12:00:00Z'))
    expect(await estiKinds()).toEqual(['esti_reminder'])

    await insertRegistration(stay.id, guest, 'submitted')
    await run(at('2027-03-28T12:05:00Z'))
    expect(await estiKinds()).toEqual([])
  })

  test('counts confirmed guests that no row was planned for yet, until they are submitted', async () => {
    const stay = await insertStay({
      arrivalOn: '2027-03-28',
      departureOn: '2027-03-30',
    })
    await setGuestCounts(stay.id, 1)
    const guest = await addConfirmedGuest(stay.id)

    await run(at('2027-03-28T17:30:00Z'), LATE_CHECK_IN)
    const reminder = (await openRows()).find((r) => r.kind === 'esti_reminder')
    expect(reminder?.body).toContain('1 guest not in a submitted batch')

    await insertRegistration(stay.id, guest, 'submitted')
    await run(at('2027-03-28T17:35:00Z'), LATE_CHECK_IN)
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

  test('an unreadable ID still counts for reminders', async () => {
    const stay = await insertStay()
    await setGuestCounts(stay.id, 1)
    await addUnreadableGuest(stay.id)
    await run(at('2027-01-10T18:05:00Z'))
    expect(await estiKinds()).toEqual(['esti_reminder'])
  })

  test('a guest joining on day ten has their own reminder window, even across a clock change', async () => {
    const stay = await insertStay({
      arrivalOn: '2027-03-19',
      departureOn: '2027-04-12',
    })
    await setGuestCounts(stay.id, 2)
    const first = await addConfirmedGuest(stay.id)
    await insertRegistration(stay.id, first, 'submitted')
    const late = await addConfirmedGuest(stay.id)
    await db.execute(
      sql`update guest set arrival_on='2027-03-28', created_at='2027-03-19T10:00:00Z' where id=${late}`,
    )
    await run(at('2027-03-19T17:00:00Z'))
    expect(await estiKinds()).toEqual([])
    await run(at('2027-03-28T11:59:59Z'))
    expect(await estiKinds()).toEqual([])
    await run(at('2027-03-28T12:00:00Z'))
    expect(await estiKinds()).toEqual(['esti_reminder'])
    await run(at('2027-04-04T20:59:59Z'))
    expect(await estiKinds()).toEqual(['esti_reminder'])
    await run(at('2027-04-04T21:00:00Z'))
    expect(await estiKinds()).toEqual([])
  })

  test('a late entry or a new correction reopens a reminder for a long stay', async () => {
    const stay = await insertStay({ departureOn: '2027-02-11' })
    await setGuestCounts(stay.id, 1)
    const guest = await addConfirmedGuest(stay.id)
    await db.execute(
      sql`update guest set created_at='2027-01-20T08:00:00Z' where id=${guest}`,
    )
    await run(at('2027-01-20T10:00:00Z'))
    expect(await estiKinds()).toEqual(['esti_reminder'])
    await insertRegistration(stay.id, guest, 'done_in_portal')
    await run(at('2027-01-20T10:01:00Z'))
    expect(await estiKinds()).toEqual([])
    await insertRegistration(stay.id, guest, 'pending')
    await db.execute(
      sql`update registration set action='UPD', created_at='2027-01-30T08:00:00Z' where status='pending'`,
    )
    await run(at('2027-01-30T10:00:00Z'))
    expect(await estiKinds()).toEqual(['esti_reminder'])
    await run(at('2027-02-07T10:00:00Z'))
    expect(await estiKinds()).toEqual([])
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

describe('a stay arriving soon with no written guest link', () => {
  // Arrival 2027-01-10, check-in 15:00 Sofia = 13:00Z, so the 72 h window opens 2027-01-07T13:00Z.
  const linkMissing = async () =>
    (await openRows()).filter((r) => r.kind === 'link_missing')
  const withCutover = (
    cutoverOn: string | null,
  ): Partial<RunAlertChecksDeps> => ({
    settings: { ...SETTINGS, cutoverOn },
  })

  test('is raised urgent inside 72 h of check-in, naming the likely causes, and not before', async () => {
    const stay = await insertStay()

    await run(at('2027-01-07T12:55:00Z'))
    expect(await linkMissing()).toEqual([])

    await run(at('2027-01-07T13:00:00Z'))
    expect(await linkMissing()).toEqual([
      expect.objectContaining({
        severity: 'urgent',
        repeats: 1,
        dedupeKey: `link_missing:${stay.id}`,
        body: expect.stringContaining('links.cutover_on') as unknown,
      }),
    ])
    expect((await linkMissing())[0]?.body).toContain('Beds24')
    expect((await linkMissing())[0]?.body).not.toContain('GUEST_ORIGIN')
    expect((await linkMissing())[0]?.body).not.toContain('not set')
  })

  test('covers a link that exists but was never written, and resolves once it is written', async () => {
    const stay = await insertStay()
    const link = await insertLink(stay.id)

    await run(at('2027-01-08T13:00:00Z'))
    expect(await linkMissing()).toHaveLength(1)
    await run(at('2027-01-08T13:05:00Z'))
    expect(await linkMissing()).toHaveLength(1)

    await db.execute(
      sql`update guest_link set written_at = '2027-01-08T13:06:00Z' where id = ${link}`,
    )
    await run(at('2027-01-08T13:10:00Z'))
    expect(await linkMissing()).toEqual([])
  })

  test('is not raised for a stay before a set cut-over day (the shadow week), but is on or after it', async () => {
    await insertStay()

    await run(at('2027-01-08T13:00:00Z'), withCutover('2027-01-11'))
    expect(await linkMissing()).toEqual([])

    await run(at('2027-01-08T13:05:00Z'), withCutover('2027-01-10'))
    expect(await linkMissing()).toHaveLength(1)
  })

  test('is not raised while the cut-over date is empty (the deliberate shadow week), and an open one resolves', async () => {
    await insertStay()
    await run(at('2027-01-08T13:00:00Z'))
    expect(await linkMissing()).toHaveLength(1)

    await run(at('2027-01-08T13:05:00Z'), withCutover(null))
    expect(await linkMissing()).toEqual([])
  })

  test('is raised for a cut-over value that is not a date', async () => {
    await insertStay()
    await run(at('2027-01-08T13:00:00Z'), withCutover('not a date'))
    expect(await linkMissing()).toHaveLength(1)
  })

  test('is not raised, and an open one resolves, where Beds24 writes are not possible', async () => {
    await insertStay()
    await run(at('2027-01-08T13:00:00Z'))
    expect(await linkMissing()).toHaveLength(1)

    await run(at('2027-01-08T13:05:00Z'), { linkWritesPossible: false })
    expect(await linkMissing()).toEqual([])
  })

  test('waits while a link_not_written alert is open for the stay, and returns when it closes', async () => {
    const stay = await insertStay()
    await raiseDirect(
      {
        kind: 'link_not_written',
        stay: { ...fakeStayRef(), id: stay.id },
        checkInAt: null,
      },
      at('2027-01-08T12:00:00Z'),
    )

    await run(at('2027-01-08T13:00:00Z'))
    expect(await linkMissing()).toEqual([])

    await db.execute(
      sql`update alert set resolved_at = '2027-01-08T13:01:00Z' where kind = 'link_not_written'`,
    )
    await run(at('2027-01-08T13:05:00Z'))
    expect(await linkMissing()).toHaveLength(1)
  })

  test('waits the late-booking delay after the booking last changed', async () => {
    const stay = await insertStay()
    await db.execute(
      sql`update stay set beds24_modified_at = '2027-01-09T12:00:00Z' where id = ${stay.id}`,
    )

    await run(at('2027-01-09T12:59:00Z'))
    expect(await linkMissing()).toEqual([])

    await run(at('2027-01-09T13:00:00Z'))
    expect(await linkMissing()).toHaveLength(1)
  })

  test('is resolved when the stay is cancelled, checked in or departed', async () => {
    const cancelled = await insertStay()
    await run(at('2027-01-08T13:00:00Z'))
    expect(await linkMissing()).toHaveLength(1)
    await updateStay(cancelled.id, { status: 'cancelled' })
    await run(at('2027-01-08T13:05:00Z'))
    expect(await linkMissing()).toEqual([])

    const done = await insertStay()
    await run(at('2027-01-09T10:00:00Z'))
    expect(await linkMissing()).toHaveLength(1)
    await completeCheckIn(done.id, at('2027-01-09T10:30:00Z'))
    await run(at('2027-01-09T10:35:00Z'))
    expect(await linkMissing()).toEqual([])
  })
})

describe('an apartment with no way in for a stay arriving soon', () => {
  const noAccess = async () =>
    (await openRows()).filter((r) => r.kind === 'no_access_point')
  const NOW = at('2027-01-08T13:00:00Z')

  test('is raised urgent when the apartment has no active access point, and resolves once one exists', async () => {
    const stay = await insertStay()
    await db.execute(sql`truncate access_point cascade`)

    await run(NOW)
    expect(await noAccess()).toEqual([
      expect.objectContaining({
        severity: 'urgent',
        repeats: 1,
        dedupeKey: `no_access_point:${stay.id}`,
      }),
    ])

    await insertPoint({
      method: 'instructions',
      instructions: { en: 'x', bg: 'x' },
      kind: 'lockbox',
      deviceId: null,
    })
    await run(at('2027-01-08T13:05:00Z'))
    expect(await noAccess()).toEqual([])
  })

  test('does not count an inactive point, but counts a shared one', async () => {
    await insertStay()
    await db.execute(sql`update access_point set active = false`)
    await run(NOW)
    expect(await noAccess()).toHaveLength(1)

    await insertPoint({
      apartmentId: null,
      kind: 'building_entrance',
      method: 'instructions',
      instructions: { en: 'x', bg: 'x' },
      deviceId: null,
    })
    await run(at('2027-01-08T13:05:00Z'))
    expect(await noAccess()).toEqual([])
  })

  test("ignores another apartment's point, a stay outside 72 h, and a stay with no apartment", async () => {
    await insertStay()
    await db.execute(sql`update access_point set apartment_id = ${A11_ID}`)

    await run(at('2027-01-07T12:55:00Z'))
    expect(await noAccess()).toEqual([])

    await run(NOW)
    expect(await noAccess()).toHaveLength(1)

    await resetAlertTables()
    await insertStay({ apartmentId: null })
    await run(NOW)
    expect(await noAccess()).toEqual([])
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

  test('with watchSince, a job that never recorded a success is judged from that time', async () => {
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

describe("a departed stay's event alerts", () => {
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
    // Delivered (the departure clean-up closes only an alert a channel has delivered).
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

describe('unreadable guest names', () => {
  const NAMES_KEY = 'sync_failing:data_key:lead_names'
  const setNameEnc = (stayId: string, value: string | null) =>
    db.execute(
      sql`update stay set lead_name_enc = ${value} where id = ${stayId}`,
    )

  test('a stay whose guest name cannot be decrypted raises the data-key alert, resolved once the names read again', async () => {
    const stay = await insertStay()
    await insertLink(stay.id, { writtenAt: at('2027-01-05T10:00:00Z') })
    await setNameEnc(stay.id, 'v1:not-a-real-ciphertext')

    await run(at('2027-01-08T10:00:00Z'))
    const alert = (await openRows()).find((r) => r.dedupeKey === NAMES_KEY)
    expect(alert?.title).toBe('Guest names cannot be read')
    expect(alert?.body).toMatch(/DATA_KEY_V1/)

    await setNameEnc(stay.id, null)
    await run(at('2027-01-08T10:05:00Z'))
    expect((await openRows()).map((r) => r.dedupeKey)).not.toContain(NAMES_KEY)
  })
})
