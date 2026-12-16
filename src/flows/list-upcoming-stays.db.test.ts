// The admin stays list against a real Postgres: which stays it lists and in what order, the statuses read from the
// check-in, guests, link, grants, registration rows and open alerts, the "needs attention" list (pinned first), and
// that the whole list is one query however many stays there are.
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { buildAlert } from '#/modules/alerts'
import { raiseAlert } from '#/modules/alerts/index.server'
import type { AlertSubject } from '#/modules/alerts'
import {
  A10_ID,
  cipher,
  completeCheckIn,
  db,
  insertPoint,
  insertStay,
  releaseCheckIn,
} from './access-flows.test-support'
import {
  ADMIN_ORIGIN,
  addConfirmedGuest,
  insertLink,
  insertRegistration,
  resetAlertTables,
  setGuestCounts,
  setLeadName,
} from './alert-flows.test-support'
import { batchFor } from './check-in-flows.test-support'
import { listStaysForAdmin } from './list-upcoming-stays'

/** 2027-01-09 14:00 Sofia. */
const NOW = new Date('2027-01-09T12:00:00Z')
const FAKE_NAME = 'Testina Fakeova'
const deps = { db, cipher, now: () => NOW }

async function insertGrant(
  stayId: string,
  status: string,
  over: { readonly held?: boolean } = {},
): Promise<void> {
  const pointId = await insertPoint({ deviceId: `dev-${stayId.slice(-6)}` })
  const id = crypto.randomUUID()
  await db.execute(sql`
    insert into access_grant (id, stay_id, access_point_id, apartment_id, provider_key_name, starts_at, ends_at,
      status, revoke_held)
    values (${id}, ${stayId}, ${pointId}, ${A10_ID}, ${`aptm-t-${id}`}, '2027-01-10T13:00:00Z',
      '2027-01-12T09:00:00Z', ${status}, ${over.held ?? false})`)
}

async function raise(subject: AlertSubject): Promise<void> {
  const built = buildAlert(subject, {
    now: NOW,
    adminOrigin: ADMIN_ORIGIN,
    linkFailureUrgentHours: 72,
  })
  if (!built.ok) throw new Error('test alert refused')
  await raiseAlert(db, built.value, NOW)
}

const stayRef = (id: string, bookingId: number) => ({
  id,
  beds24BookingId: bookingId,
  apartmentCode: 'A10',
  arrivalOn: '2027-01-10',
  departureOn: '2027-01-12',
})

beforeEach(resetAlertTables)
afterAll(async () => {
  await resetAlertTables()
  await db.$client.end()
})

describe('which stays, in what order', () => {
  test('past pages split equal arrival dates consistently and recover from a stale page', async () => {
    const rows = await Promise.all(
      Array.from({ length: 201 }, () =>
        insertStay({
          arrivalOn: '2025-01-03',
          departureOn: '2025-01-06',
        }),
      ),
    )
    const first = await listStaysForAdmin('past', deps)
    const last = await listStaysForAdmin('past', deps, 2)
    expect(first).toMatchObject({ page: 1, pages: 2 })
    expect(last).toMatchObject({ page: 2, pages: 2 })
    expect(first.stays).toHaveLength(200)
    expect(last.stays).toHaveLength(1)
    expect([...first.stays, ...last.stays].map((s) => s.id)).toEqual(
      rows
        .map((s) => s.id)
        .sort()
        .reverse(),
    )
    expect(await listStaysForAdmin('past', deps, 3)).toEqual(first)
    expect(await listStaysForAdmin('current', deps, 2)).toMatchObject({
      page: 1,
      pages: 1,
      stays: [],
    })
  })
  test('current and upcoming stays by arrival; past ones only behind the filter, newest first', async () => {
    const later = await insertStay({
      arrivalOn: '2027-02-01',
      departureOn: '2027-02-03',
    })
    const inside = await insertStay({
      arrivalOn: '2027-01-08',
      departureOn: '2027-01-10',
    })
    const leavingToday = await insertStay({
      arrivalOn: '2027-01-07',
      departureOn: '2027-01-09',
    })
    const old = await insertStay({
      arrivalOn: '2026-12-01',
      departureOn: '2026-12-03',
    })
    const older = await insertStay({
      arrivalOn: '2026-11-01',
      departureOn: '2026-11-03',
    })

    const current = await listStaysForAdmin('current', deps)
    const past = await listStaysForAdmin('past', deps)

    expect(current.today).toBe('2027-01-09')
    expect(current.stays.map((s) => s.id)).toEqual([
      leavingToday.id,
      inside.id,
      later.id,
    ])
    expect(past.stays.map((s) => s.id)).toEqual([old.id, older.id])
  })

  test('shows the apartment, the short id, the guest counts and the lead name only', async () => {
    const stay = await insertStay()
    await setLeadName(stay.id, FAKE_NAME)
    await setGuestCounts(stay.id, 2, 1)

    const [item] = (await listStaysForAdmin('current', deps)).stays

    expect(item).toMatchObject({
      apartmentCode: 'A10',
      beds24BookingId: stay.bookingId,
      shortId: stay.bookingId.toString(36),
      arrivalOn: '2027-01-10',
      departureOn: '2027-01-12',
      leadName: FAKE_NAME,
      guests: { booked: 3, confirmed: 0 },
    })
  })

  test('a lead name that cannot be read is left out, not a failed list', async () => {
    const stay = await insertStay()
    await db.execute(
      sql`update stay set lead_name_enc = 'not-a-ciphertext' where id = ${stay.id}`,
    )
    const quiet = vi.spyOn(process.stderr, 'write').mockReturnValue(true)
    const list = await listStaysForAdmin('current', deps)
    quiet.mockRestore()
    expect(list.stays[0]?.leadName).toBeNull()
  })
})

describe('statuses', () => {
  test('a quiet stay: link not created, check-in not started, code not due, waiting for check-in', async () => {
    await insertStay()
    const [item] = (await listStaysForAdmin('current', deps)).stays
    expect(item.statuses).toMatchObject({
      link: { value: 'not_created' },
      checkIn: { value: 'not_started' },
      doorCode: { value: 'not_due' },
      esti: { value: 'waiting_for_check_in' },
      attention: [],
    })
  })

  test('reads the link, the check-in with guests missing, the code and the ЕСТИ rows', async () => {
    const stay = await insertStay()
    await setGuestCounts(stay.id, 2)
    await insertLink(stay.id, { writtenAt: NOW, firstOpenedAt: NOW })
    await completeCheckIn(stay.id, NOW)
    const guestId = await addConfirmedGuest(stay.id)
    await insertGrant(stay.id, 'confirmed')
    await insertRegistration(stay.id, guestId, 'exported')

    const [item] = (await listStaysForAdmin('current', deps)).stays

    expect(item.guests).toEqual({ booked: 2, confirmed: 1 })
    expect(item.statuses).toMatchObject({
      link: { value: 'opened' },
      checkIn: { value: 'guests_missing' },
      doorCode: { value: 'confirmed' },
      esti: { value: 'exported' },
      attention: ['guests_missing'],
    })
  })

  test('a released stay without guests, a stay without an apartment', async () => {
    const released = await insertStay()
    await releaseCheckIn(released.id, NOW)
    const unplaced = await insertStay({
      apartmentId: null,
      arrivalOn: '2027-01-11',
    })

    const list = await listStaysForAdmin('current', deps)
    const byId = new Map(list.stays.map((s) => [s.id, s]))

    expect(byId.get(released.id)?.statuses.esti.value).toBe('data_missing')
    expect(byId.get(released.id)?.statuses.attention).toContain(
      'released_without_guests',
    )
    expect(byId.get(unplaced.id)?.apartmentCode).toBeNull()
    expect(byId.get(unplaced.id)?.statuses.doorCode.value).toBe(
      'waiting_for_apartment',
    )
  })
})

describe('needs attention', () => {
  test('lists stays with an open alert or a problem; a held code overlapping another stay is pinned first', async () => {
    const quiet = await insertStay({ arrivalOn: '2027-01-10' })
    const failing = await insertStay({ arrivalOn: '2027-01-11' })
    await insertGrant(failing.id, 'failed')
    const alerted = await insertStay({
      arrivalOn: '2027-01-12',
      departureOn: '2027-01-14',
    })
    await raise({
      kind: 'link_not_opened',
      stay: stayRef(alerted.id, alerted.bookingId),
    })
    const held = await insertStay({
      arrivalOn: '2027-01-13',
      departureOn: '2027-01-15',
    })
    await insertGrant(held.id, 'confirmed', { held: true })
    await raise({
      kind: 'held_code',
      stay: stayRef(held.id, held.bookingId),
      overlapsAnotherStay: true,
    })

    const list = await listStaysForAdmin('current', deps)

    expect(list.stays.map((s) => s.id)).toEqual([
      quiet.id,
      failing.id,
      alerted.id,
      held.id,
    ])
    expect(list.needsAttention.map((s) => s.id)).toEqual([
      held.id,
      failing.id,
      alerted.id,
    ])
    expect(list.needsAttention[0]?.statuses.pinned).toBe(true)
  })

  test('a resolved alert no longer counts', async () => {
    const stay = await insertStay()
    await raise({
      kind: 'link_not_opened',
      stay: stayRef(stay.id, stay.bookingId),
    })
    await db.execute(sql`update alert set resolved_at = now()`)
    expect((await listStaysForAdmin('current', deps)).needsAttention).toEqual(
      [],
    )
  })
})

async function insertRow(
  stayId: string,
  guestId: string,
  row: {
    readonly action: 'NEW' | 'UPD' | 'DEL'
    readonly status: 'pending' | 'submitted'
    readonly arrivalOn?: string
  },
): Promise<void> {
  // A row with an arrival day carries a whole snapshot, as the planner writes it.
  const filled = row.arrivalOn !== undefined
  const batchId = await batchFor(row.status)
  await db.execute(sql`
    insert into registration (id, stay_id, guest_id, apartment_id, place_uin, register_uin, action, status, batch_id, row_hash,
      arrival_on, departure_on, check_in_at, check_out_at, room, avg_night_price)
    values (${crypto.randomUUID()}, ${stayId}, ${guestId}, ${A10_ID}, '123456', ${crypto.randomUUID()},
      ${row.action}, ${row.status}, ${batchId}, ${'h'.repeat(64)}, ${row.arrivalOn ?? null},
      ${filled ? '2027-01-20' : null}, ${filled ? '2027-01-12T13:00:00Z' : null},
      ${filled ? '2027-01-20T09:00:00Z' : null}, ${filled ? 'A10' : null}, ${filled ? '120.00' : null})`)
}

async function setCorrectionsInCsv(on: boolean): Promise<void> {
  await db.execute(sql`
    insert into setting (key, value) values ('esti.corrections_in_csv', ${JSON.stringify(on)}::jsonb)
    on conflict (key) do update set value = excluded.value`)
}

describe('needs attention for departed stays', () => {
  afterAll(async () => {
    await db.execute(
      sql`delete from setting where key = 'esti.corrections_in_csv'`,
    )
  })

  test('a departed stay still listed for an open alert, a correction due or a code left on the keypad; never in the list itself', async () => {
    const quietPast = await insertStay({
      arrivalOn: '2027-01-03',
      departureOn: '2027-01-05',
    })
    const alerted = await insertStay({
      arrivalOn: '2027-01-04',
      departureOn: '2027-01-06',
    })
    await raise({
      kind: 'code_changed',
      stay: {
        ...stayRef(alerted.id, alerted.bookingId),
        arrivalOn: '2027-01-04',
        departureOn: '2027-01-06',
      },
      withinProtectionWindow: false,
    })
    const corrected = await insertStay({
      arrivalOn: '2027-01-05',
      departureOn: '2027-01-07',
    })
    const guestId = await addConfirmedGuest(corrected.id)
    await insertRow(corrected.id, guestId, {
      action: 'NEW',
      status: 'submitted',
    })
    await insertRow(corrected.id, guestId, { action: 'UPD', status: 'pending' })
    const leftOnKeypad = await insertStay({
      arrivalOn: '2027-01-06',
      departureOn: '2027-01-08',
    })
    await insertGrant(leftOnKeypad.id, 'revoke_unverified')
    const failedPast = await insertStay({
      arrivalOn: '2027-01-06',
      departureOn: '2027-01-08',
    })
    await insertGrant(failedPast.id, 'failed')
    const current = await insertStay({ arrivalOn: '2027-01-10' })

    const list = await listStaysForAdmin('current', deps)

    expect(list.stays.map((s) => s.id)).toEqual([current.id])
    expect(list.needsAttention.map((s) => s.id)).toEqual([
      alerted.id,
      corrected.id,
      leftOnKeypad.id,
    ])
    expect(list.needsAttention.map((s) => s.statuses.attention)).toEqual([
      ['open_alert'],
      ['esti_correction'],
      ['door_code'],
    ])
    expect(list.stays.map((s) => s.id)).not.toContain(quietPast.id)
    expect(list.needsAttention.map((s) => s.id)).not.toContain(failedPast.id)
  })

  test('an open problem report puts a stay, current or departed, on the list; a resolved one does not (spec 3.7)', async () => {
    const report = async (stayId: string, status: 'open' | 'resolved') =>
      db.execute(sql`
        insert into problem_report (id, stay_id, client_id, category, message, status)
        values (${crypto.randomUUID()}, ${stayId}, ${crypto.randomUUID()}, 'wifi', 'x', ${status})`)
    const departedOpen = await insertStay({
      arrivalOn: '2027-01-04',
      departureOn: '2027-01-06',
    })
    await report(departedOpen.id, 'open')
    const departedResolved = await insertStay({
      arrivalOn: '2027-01-04',
      departureOn: '2027-01-06',
    })
    await report(departedResolved.id, 'resolved')
    const current = await insertStay({ arrivalOn: '2027-01-08' })
    await completeCheckIn(current.id, NOW)
    await addConfirmedGuest(current.id)
    await addConfirmedGuest(current.id)
    await report(current.id, 'open')

    const list = await listStaysForAdmin('current', deps)

    const reasons = new Map(
      list.needsAttention.map((s) => [s.id, s.statuses.attention]),
    )
    expect(reasons.get(departedOpen.id)).toEqual(['open_problem'])
    expect(reasons.get(current.id)).toContain('open_problem')
    expect(reasons.has(departedResolved.id)).toBe(false)
  })

  test('a departed stay whose guests were never entered stays on the list until ЕСТИ has rows reported, or the data is purged', async () => {
    const departedStay = async () => {
      const stay = await insertStay({
        arrivalOn: '2027-01-03',
        departureOn: '2027-01-05',
      })
      await setGuestCounts(stay.id, 2)
      return stay
    }
    const missing = await departedStay()
    await completeCheckIn(missing.id, NOW)
    await addConfirmedGuest(missing.id)
    const released = await departedStay()
    await releaseCheckIn(released.id, NOW)
    const reported = await departedStay()
    await completeCheckIn(reported.id, NOW)
    const reportedGuest = await addConfirmedGuest(reported.id)
    await insertRow(reported.id, reportedGuest, {
      action: 'NEW',
      status: 'submitted',
    })
    const purged = await departedStay()
    await releaseCheckIn(purged.id, NOW)
    await db.execute(
      sql`update stay set purged_at = ${NOW.toISOString()} where id = ${purged.id}`,
    )
    const cancelled = await departedStay()
    await releaseCheckIn(cancelled.id, NOW)
    await db.execute(
      sql`update stay set status = 'cancelled' where id = ${cancelled.id}`,
    )

    const list = await listStaysForAdmin('current', deps)

    expect(
      list.needsAttention.map((s) => [s.id, s.statuses.attention]),
    ).toEqual([
      [missing.id, ['guests_missing']],
      [released.id, ['released_without_guests']],
    ])
  })

  test('a cancelled stay has no check-in pill to fill in', async () => {
    const stay = await insertStay()
    await setGuestCounts(stay.id, 2)
    await completeCheckIn(stay.id, NOW)
    await db.execute(
      sql`update stay set status = 'cancelled' where id = ${stay.id}`,
    )

    const [item] = (await listStaysForAdmin('current', deps)).stays

    expect(item.statuses.checkIn.value).toBe('cancelled')
    expect(item.statuses.attention).toEqual([])
  })

  test('the code status is the worst door: a failed entrance is not hidden by a confirmed apartment door', async () => {
    const stay = await insertStay()
    await insertGrant(stay.id, 'confirmed')
    await insertGrant(stay.id, 'failed')

    const [item] = (await listStaysForAdmin('current', deps)).stays

    expect(item.statuses.doorCode.value).toBe('failed')
    expect(item.statuses.attention).toContain('door_code')
  })

  test('ЕСТИ rows waiting from their arrival day need attention; with corrections in the CSV a UPD is waiting, not due', async () => {
    const arrived = await insertStay({
      arrivalOn: '2027-01-09',
      departureOn: '2027-01-11',
    })
    const arrivedGuest = await addConfirmedGuest(arrived.id)
    await insertRow(arrived.id, arrivedGuest, {
      action: 'NEW',
      status: 'pending',
      arrivalOn: '2027-01-09',
    })
    const ahead = await insertStay({
      arrivalOn: '2027-01-12',
      departureOn: '2027-01-14',
    })
    const aheadGuest = await addConfirmedGuest(ahead.id)
    await insertRow(ahead.id, aheadGuest, {
      action: 'NEW',
      status: 'pending',
      arrivalOn: '2027-01-12',
    })
    const corrected = await insertStay({
      arrivalOn: '2027-01-13',
      departureOn: '2027-01-15',
    })
    const correctedGuest = await addConfirmedGuest(corrected.id)
    await insertRow(corrected.id, correctedGuest, {
      action: 'NEW',
      status: 'submitted',
    })
    await insertRow(corrected.id, correctedGuest, {
      action: 'UPD',
      status: 'pending',
    })

    await setCorrectionsInCsv(false)
    const off = await listStaysForAdmin('current', deps)
    expect(off.needsAttention.map((s) => [s.id, s.statuses.attention])).toEqual(
      [
        [arrived.id, ['esti_waiting']],
        [corrected.id, ['esti_correction']],
      ],
    )

    await setCorrectionsInCsv(true)
    const on = await listStaysForAdmin('current', deps)
    const item = on.stays.find((s) => s.id === corrected.id)
    expect(item?.statuses.esti.value).toBe('ready')
    expect(item?.statuses.attention).toEqual(['esti_waiting'])
  })
})

test('the whole list is one stays query (plus the ЕСТИ setting read), however many stays', async () => {
  for (let i = 0; i < 12; i += 1) {
    const stay = await insertStay()
    await insertLink(stay.id)
    await completeCheckIn(stay.id, NOW)
  }
  const execute = vi.spyOn(db, 'execute')
  const list = await listStaysForAdmin('current', deps)
  expect(list.stays).toHaveLength(12)
  expect(execute).toHaveBeenCalledTimes(1)
  execute.mockRestore()
})
