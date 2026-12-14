// The v1 scorecard against a real Postgres: seeded stays that are clean, silently locked out, alerted in time, shown
// the lockbox fallback, given a code for the other apartment or a held code on a door another stay uses, guests
// reported to ЕСТИ on time and late, and check-ins completed in each page language. Every count is worked out by hand
// from the seed. Rows are written with plain SQL (the flows folder may not reach module schemas).
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import { newId } from '#/shared/ids'
import {
  A10_ID,
  A11_ID,
  db,
  insertPoint,
  insertStay,
} from './access-flows.test-support'
import { insertLink, resetAlertTables } from './alert-flows.test-support'
import { loadV1Scorecard } from './v1-scorecard'
import type { ScorecardMonth } from './v1-scorecard'

/** 2027-02-20 12:00 Sofia. */
const NOW = new Date('2027-02-20T10:00:00Z')
const load = () => loadV1Scorecard({ db, now: () => NOW })

/** The arrival moment of a stay without check-in times: 15:00 Sofia, 13:00Z in winter. */
const arrivalAt = (day: string) => new Date(`${day}T13:00:00Z`)
const hoursBefore = (at: Date, hours: number) =>
  new Date(at.getTime() - hours * 3_600_000)
const iso = (at: Date) => at.toISOString()

async function stayOn(
  arrivalOn: string,
  over: {
    readonly status?: 'confirmed' | 'cancelled'
    readonly apartmentId?: string
  } = {},
): Promise<string> {
  const stay = await insertStay({
    arrivalOn,
    departureOn: arrivalOn,
    ...over,
  })
  return stay.id
}

async function checkInOf(stayId: string): Promise<string> {
  const existing = await db.execute(
    sql`select id from check_in where stay_id = ${stayId}`,
  )
  const found = existing.rows.at(0)
  if (found !== undefined) return String(found.id)
  const id = newId()
  await db.execute(
    sql`insert into check_in (id, stay_id, status) values (${id}, ${stayId}, 'not_started')`,
  )
  return id
}

async function completeCheckIn(
  stayId: string,
  by: 'guest' | 'owner',
  at: Date,
) {
  const id = await checkInOf(stayId)
  await db.execute(sql`update check_in set status = 'completed', completed_by = ${by},
    completed_at = ${iso(at)} where id = ${id}`)
}

/** The page language the check-in was started in (check_in.locale), as the guest's page stores it. */
async function setLocale(stayId: string, locale: 'en' | 'bg'): Promise<void> {
  await db.execute(
    sql`update check_in set locale = ${locale} where id = ${await checkInOf(stayId)}`,
  )
}

async function addGuest(
  stayId: string,
  entryMethod: 'typed' | 'scanned' | 'owner',
): Promise<string> {
  const checkInId = await checkInOf(stayId)
  const id = newId()
  // Positions are unique within a check-in (a database rule), so each guest takes the next one.
  await db.execute(sql`insert into guest (id, stay_id, check_in_id, position, entry_method, status)
    values (${id}, ${stayId}, ${checkInId},
      (select coalesce(max(position), 0) + 1 from guest where check_in_id = ${checkInId}),
      ${entryMethod}, 'confirmed')`)
  return id
}

async function register(
  stayId: string,
  guestId: string,
  over: {
    readonly action?: 'NEW' | 'UPD'
    readonly status: string
    readonly exportedAt?: Date
  },
): Promise<void> {
  const exportedAt = over.exportedAt === undefined ? null : iso(over.exportedAt)
  // An exported or submitted row must name its batch (a database rule), so give it one of its own.
  const batchId =
    over.status === 'exported' || over.status === 'submitted' ? newId() : null
  if (batchId !== null) {
    await db.execute(sql`insert into registration_batch (id, apartment_id, place_uin, row_count, exported_at)
      values (${batchId}, ${A10_ID}, '123456', 1, ${exportedAt})`)
  }
  await db.execute(sql`insert into registration (id, stay_id, guest_id, apartment_id, place_uin, register_uin,
      action, status, exported_at, batch_id)
    values (${newId()}, ${stayId}, ${guestId}, ${A10_ID}, '123456', ${newId()}, ${over.action ?? 'NEW'},
      ${over.status}, ${exportedAt}, ${batchId})`)
}

async function grant(
  stayId: string,
  pointId: string,
  over: {
    readonly apartmentId?: string
    readonly status?: string
    readonly held?: boolean
    readonly confirmedAt?: Date
    readonly shown?: boolean
    readonly startsAt?: string
    readonly endsAt?: string
  } = {},
): Promise<void> {
  const id = newId()
  await db.execute(sql`insert into access_grant (id, stay_id, access_point_id, apartment_id, provider_key_name,
      starts_at, ends_at, status, revoke_held, confirmed_at, first_shown_at)
    values (${id}, ${stayId}, ${pointId}, ${over.apartmentId ?? A10_ID}, ${`aptm-t-${id}`},
      ${over.startsAt ?? '2027-01-01T13:00:00Z'}, ${over.endsAt ?? '2027-01-03T09:00:00Z'},
      ${over.status ?? 'confirmed'}, ${over.held ?? false},
      ${over.confirmedAt === undefined ? null : iso(over.confirmedAt)},
      ${over.shown === true ? iso(NOW) : null})`)
}

async function alertAbout(
  stayId: string,
  kind: string,
  at: Date,
): Promise<void> {
  const id = newId()
  await db.execute(sql`insert into alert (id, kind, severity, dedupe_key, subject_type, subject_id, title, body,
      created_at)
    values (${id}, ${kind}, 'normal', ${`${kind}:${id}`}, 'stay', ${stayId}, 'title', 'body', ${iso(at)})`)
}

async function ownerAudit(
  action: string,
  subjectType: string,
  subjectId: string,
): Promise<void> {
  await db.execute(sql`insert into audit_log (id, actor, action, subject_type, subject_id)
    values (${newId()}, 'owner', ${action}, ${subjectType}, ${subjectId})`)
}

/** A stay whose whole path worked: link written and opened, guest check-in, confirmed code, exported on time. */
async function cleanStay(
  arrivalOn: string,
): Promise<{ stayId: string; guestId: string }> {
  const arrival = arrivalAt(arrivalOn)
  const stayId = await stayOn(arrivalOn)
  await insertLink(stayId, {
    writtenAt: hoursBefore(arrival, 72),
    firstOpenedAt: hoursBefore(arrival, 30),
  })
  await completeCheckIn(stayId, 'guest', hoursBefore(arrival, 20))
  await grant(
    stayId,
    await insertPoint({ deviceId: `dev-${stayId.slice(-6)}` }),
    {
      confirmedAt: hoursBefore(arrival, 40),
    },
  )
  return { stayId, guestId: '' }
}

async function seedJanuary(): Promise<void> {
  // S1: clean; its guest scanned and reported on arrival day; a second guest typed, reported a day late; one pending UPD.
  const one = await cleanStay('2027-01-10')
  const scanned = await addGuest(one.stayId, 'scanned')
  await register(one.stayId, scanned, {
    status: 'exported',
    exportedAt: new Date('2027-01-10T08:00:00Z'),
  })
  await register(one.stayId, scanned, { action: 'UPD', status: 'pending' })
  const typed = await addGuest(one.stayId, 'typed')
  await register(one.stayId, typed, {
    status: 'exported',
    exportedAt: new Date('2027-01-11T08:00:00Z'),
  })

  // S2: would be clean, but the owner entered the guest by hand.
  const two = await cleanStay('2027-01-12')
  const byOwner = await addGuest(two.stayId, 'owner')
  await register(two.stayId, byOwner, {
    status: 'submitted',
    exportedAt: new Date('2027-01-12T07:00:00Z'),
  })
  await ownerAudit('guest_entered', 'guest', byOwner)
  // Page languages: S1 checked in in English; S2's check-in has none stored (counted as not recorded).
  await setLocale(one.stayId, 'en')

  // S3 to S7: no code, link not opened, no check-in.
  await stayOn('2027-01-14') // S3: silent
  const alerted = await stayOn('2027-01-15') // S4: alerted 51 hours before
  // S4 started its check-in in Bulgarian but never completed it: not counted by language.
  await setLocale(alerted, 'bg')
  await alertAbout(
    alerted,
    'checkin_missing',
    hoursBefore(arrivalAt('2027-01-15'), 51),
  )
  const late = await stayOn('2027-01-16') // S5: alerted 10 hours before: too late
  await alertAbout(
    late,
    'checkin_missing',
    hoursBefore(arrivalAt('2027-01-16'), 10),
  )
  const lockbox = await stayOn('2027-01-17') // S6: shown the lockbox fallback
  await db.execute(
    sql`update stay set fallback_shown_at = ${iso(NOW)} where id = ${lockbox}`,
  )
  const lateBooking = await stayOn('2027-01-18') // S7: booked 5 hours before arrival, alerted 2 hours before
  const arrival = arrivalAt('2027-01-18')
  await db.execute(
    sql`update stay set created_at = ${iso(hoursBefore(arrival, 5))} where id = ${lateBooking}`,
  )
  await alertAbout(lateBooking, 'code_unconfirmed', hoursBefore(arrival, 2))

  // Not counted: a cancelled stay, a no-show, and a stay that has not arrived.
  await stayOn('2027-01-19', { status: 'cancelled' })
  const noShow = await stayOn('2027-01-20')
  await db.execute(
    sql`update stay set no_show_at = ${iso(NOW)}, no_show_by = 'owner' where id = ${noShow}`,
  )
  const notArrived = await stayOn('2027-02-25')
  await completeCheckIn(notArrived, 'guest', new Date('2027-02-19T10:00:00Z'))
  await setLocale(notArrived, 'bg')
}

async function seedFebruary(): Promise<void> {
  const [one, two, three, four] = [
    await stayOn('2027-02-03'),
    await stayOn('2027-02-05'),
    await stayOn('2027-02-07'),
    await stayOn('2027-02-09'),
  ]
  // A code for A11 shown on a stay in A10.
  await grant(
    one,
    await insertPoint({ deviceId: 'dev-a11-door', apartmentId: A11_ID }),
    {
      apartmentId: A11_ID,
      confirmedAt: new Date('2027-02-01T10:00:00Z'),
      shown: true,
    },
  )
  // One door, a live code for the second stay and two held codes of other stays overlapping it; only the last one has an alert.
  const door = await insertPoint({ deviceId: 'dev-shared-door' })
  await grant(two, door, {
    confirmedAt: new Date('2027-02-04T10:00:00Z'),
    shown: true,
    startsAt: '2027-02-05T13:00:00Z',
    endsAt: '2027-02-07T09:00:00Z',
  })
  await grant(three, door, {
    status: 'revoke_unverified',
    startsAt: '2027-02-06T13:00:00Z',
    endsAt: '2027-02-08T09:00:00Z',
  })
  await grant(four, door, {
    status: 'revoking',
    held: true,
    startsAt: '2027-02-06T13:00:00Z',
    endsAt: '2027-02-10T09:00:00Z',
  })
  await alertAbout(four, 'held_code', new Date('2027-02-08T10:00:00Z'))
  // A check-in completed in Bulgarian (the stay is still at risk: its link was never opened).
  await completeCheckIn(one, 'guest', new Date('2027-02-02T10:00:00Z'))
  await setLocale(one, 'bg')
}

const PLAIN_MONTH: ScorecardMonth = {
  month: '',
  stays: 0,
  cleanStays: 0,
  staysAtRisk: 0,
  alertedInTime: 0,
  shownFallback: 0,
  silentLockouts: 0,
  shownForOtherApartment: 0,
  heldOverlapping: 0,
  heldOverlappingUnreported: 0,
  guests: 0,
  guestsExportedOnTime: 0,
  correctionsPending: 0,
  guestsScanned: 0,
  guestsTyped: 0,
  guestsEnteredByOwner: 0,
  checkInsEnglish: 0,
  checkInsBulgarian: 0,
  checkInsNoLanguage: 0,
}

beforeAll(resetAlertTables)
afterAll(async () => {
  await resetAlertTables()
  await db.$client.end()
})

describe('loadV1Scorecard', () => {
  test('gives nothing for a database with no stays', async () => {
    expect(await load()).toEqual([])
  })

  test('counts the whole path, lockouts, codes, ЕСТИ, the scanner and completed check-ins by page language per month of arrival', async () => {
    await seedJanuary()
    await seedFebruary()

    expect(await load()).toEqual([
      {
        ...PLAIN_MONTH,
        month: '2027-01',
        stays: 7,
        cleanStays: 1,
        staysAtRisk: 5,
        alertedInTime: 2,
        shownFallback: 1,
        silentLockouts: 2,
        guests: 3,
        guestsExportedOnTime: 2,
        correctionsPending: 1,
        guestsScanned: 1,
        guestsTyped: 1,
        guestsEnteredByOwner: 1,
        checkInsEnglish: 1,
        checkInsNoLanguage: 1,
      },
      {
        ...PLAIN_MONTH,
        month: '2027-02',
        stays: 4,
        staysAtRisk: 4,
        silentLockouts: 4,
        shownForOtherApartment: 1,
        heldOverlapping: 2,
        heldOverlappingUnreported: 1,
        checkInsBulgarian: 1,
      },
    ])
  })

  test('returns counts only: no name, number, code or text', async () => {
    const months = await load()
    for (const row of months) {
      for (const [key, value] of Object.entries(row)) {
        if (key !== 'month') expect(typeof value).toBe('number')
      }
    }
  })

  test('reads in one read-only transaction', async () => {
    const transaction = vi.spyOn(db, 'transaction')
    await load()
    expect(transaction).toHaveBeenCalledTimes(1)
    expect(transaction.mock.calls[0]?.[1]).toEqual({ accessMode: 'read only' })
    transaction.mockRestore()
  })

  test('writes nothing', async () => {
    const before = await db.execute(sql`select
      (select count(*) from stay) as stays, (select count(*) from alert) as alerts,
      (select count(*) from audit_log) as audit, (select count(*) from guest) as guests`)
    await load()
    const after = await db.execute(sql`select
      (select count(*) from stay) as stays, (select count(*) from alert) as alerts,
      (select count(*) from audit_log) as audit, (select count(*) from guest) as guests`)
    expect(after.rows).toEqual(before.rows)
  })
})
