// `near_stay_changed` (decision 70, urgent): a cancellation, date change or room move of a stay whose door code was
// shown and is inside its protection window (`access.protect_hours`), or whose lockbox fallback was shown and has not
// ended. Raised where Beds24 changes are applied, through the webhook and the pull, against a real Postgres.
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { recordDelivery } from '#/modules/alerts/index.server'
import type { BookingSnapshot } from '#/modules/stays'
import { newId } from '#/shared/ids'
import { A10_ID, db } from './access-flows.test-support'
import { alertRows, openRows } from './alert-flows.test-support'
import { receiveBeds24Webhook } from './receive-beds24-webhook'
import type { Beds24WebhookResult } from './receive-beds24-webhook'
import { resolveDepartedStayEventAlerts } from './resolve-alert'
import { pullJob } from './scheduled/pull-job'
import {
  WEBHOOK_SECRET,
  bookingSnapshot,
  putStayTimes,
  resetJobTables,
  stayIdOfBooking,
  testServices,
} from './scheduled/jobs.test-support'

/** The default booking's check-in and check-out (15:00 and 11:00 Sofia). */
const CHECK_IN = new Date('2027-01-10T13:00:00Z')
const CHECK_OUT = new Date('2027-01-12T09:00:00Z')
/** 25 h before check-in: inside the 48 h protection window. */
const NEAR = new Date('2027-01-09T12:00:00Z')
/** A week before arrival: outside it. */
const FAR = new Date('2027-01-03T10:00:00Z')
const SHOWN_AT = new Date('2027-01-02T10:00:00Z')
const A11_ROOM = 761495
const LEAD_NAME = 'Zlatomira Vasileva-Petkova'

beforeEach(async () => {
  await resetJobTables()
  await putStayTimes()
})
afterAll(async () => {
  await resetJobTables()
  await db.$client.end()
})

/** Applies the booking once through the pull at `at` and returns its stay id. */
async function pullOnce(
  booking: BookingSnapshot,
  at: Date,
): Promise<string | null> {
  const t = testServices(at)
  t.source.seed(booking)
  expect(await pullJob(t.services)).toBe('ok')
  return stayIdOfBooking(booking.bookingId)
}

async function createdStay(booking: BookingSnapshot): Promise<string> {
  const stayId = await pullOnce(booking, SHOWN_AT)
  if (stayId === null) throw new Error('stay not created')
  return stayId
}

/** A confirmed A10 code for the stay's window; shown to the guest when `shownAt` is set. */
async function insertGrant(
  stayId: string,
  shownAt: Date | null,
): Promise<void> {
  const pointId = newId()
  const grantId = newId()
  await db.execute(sql`
    insert into access_point (id, apartment_id, name, kind, method, provider, provider_device_id, role, show_from)
    values (${pointId}, ${A10_ID}, 'A10 door', 'apartment_door', 'provider_code', 'switchbot', ${`dev-${pointId}`},
      'primary', 'after_check_in')`)
  await db.execute(sql`
    insert into access_grant (id, stay_id, access_point_id, apartment_id, provider_key_name, starts_at, ends_at,
      status, confirmed_at, first_shown_at)
    values (${grantId}, ${stayId}, ${pointId}, ${A10_ID}, ${`aptm-t-${grantId}`}, ${CHECK_IN.toISOString()},
      ${CHECK_OUT.toISOString()}, 'confirmed', ${SHOWN_AT.toISOString()}, ${shownAt?.toISOString() ?? null})`)
}

/** The booking as Beds24 sends it after a change made a minute before `at` (so the pull at `at` lists it). */
const changed = (
  booking: BookingSnapshot,
  over: Partial<BookingSnapshot>,
  at: Date,
): BookingSnapshot => ({
  ...booking,
  modifiedAt: new Date(at.getTime() - 60_000),
  ...over,
})
const LATER = new Date(NEAR.getTime() + 15 * 60_000)
const LATER_DAY = new Date('2027-01-11T10:05:00Z')

const nearAlerts = async () =>
  (await openRows())
    .filter((r) => r.kind === 'near_stay_changed')
    .map((r) => [r.severity, r.dedupeKey])

describe('near_stay_changed', () => {
  test('a date change of a near stay with a shown code raises it once, urgent; the same change again adds nothing', async () => {
    const booking = bookingSnapshot({ leadName: LEAD_NAME })
    const stayId = await createdStay(booking)
    await insertGrant(stayId, SHOWN_AT)

    await pullOnce(changed(booking, { departure: '2027-01-13' }, NEAR), NEAR)
    await pullOnce(changed(booking, { departure: '2027-01-14' }, LATER), LATER)

    expect(await nearAlerts()).toEqual([
      ['urgent', `near_stay_changed:${stayId}:dates_changed`],
    ])
    const all = (await alertRows()).filter(
      (r) => r.kind === 'near_stay_changed',
    )
    expect(all).toHaveLength(1)
    // No personal data: the stay's short id, apartment and dates only.
    expect(JSON.stringify(all)).not.toContain('Zlatomira')
  })

  test('a far stay with a shown code: no alert', async () => {
    const booking = bookingSnapshot()
    const stayId = await createdStay(booking)
    await insertGrant(stayId, SHOWN_AT)

    await pullOnce(changed(booking, { departure: '2027-01-13' }, FAR), FAR)

    expect(await nearAlerts()).toEqual([])
  })

  test('a near stay whose code was never shown: no alert', async () => {
    const booking = bookingSnapshot()
    const stayId = await createdStay(booking)
    await insertGrant(stayId, null)

    await pullOnce(changed(booking, { status: 'cancelled' }, NEAR), NEAR)

    expect(await nearAlerts()).toEqual([])
  })

  test('a change that is not about dates, room or cancellation: no alert', async () => {
    const booking = bookingSnapshot()
    const stayId = await createdStay(booking)
    await insertGrant(stayId, SHOWN_AT)

    await pullOnce(changed(booking, { numAdult: 3 }, NEAR), NEAR)

    expect(await nearAlerts()).toEqual([])
  })

  test('the webhook raises it too: a room move of a near stay with a shown code', async () => {
    const booking = bookingSnapshot()
    const stayId = await createdStay(booking)
    await insertGrant(stayId, SHOWN_AT)
    const moved = changed(booking, { roomId: A11_ROOM }, NEAR)
    const t = testServices(NEAR)
    t.source.seed(moved)

    const response = await receiveBeds24Webhook(
      t.source.webhookRequest(moved.bookingId, WEBHOOK_SECRET),
      t.services,
    )

    expect(response).toEqual({ kind: 'accepted' })
    expect(await nearAlerts()).toEqual([
      ['urgent', `near_stay_changed:${stayId}:room_moved`],
    ])
  })

  test('a cancellation after the lockbox fallback was shown (no code shown) raises it', async () => {
    const booking = bookingSnapshot()
    const stayId = await createdStay(booking)
    const arrivalDay = new Date('2027-01-10T08:00:00Z')
    await db.execute(
      sql`update stay set fallback_shown_at = ${arrivalDay.toISOString()} where id = ${stayId}`,
    )

    await pullOnce(
      changed(booking, { status: 'cancelled' }, arrivalDay),
      arrivalDay,
    )

    expect(await nearAlerts()).toEqual([
      ['urgent', `near_stay_changed:${stayId}:cancelled`],
    ])
  })
})

/** Makes every `near_stay_changed` insert fail (a raise that fails inside the apply's transaction), until `heal`. */
async function breakNearAlertInsert(): Promise<{ heal: () => Promise<void> }> {
  await db.execute(sql`
    create or replace function test_fail_near_alert() returns trigger language plpgsql as $$
    begin
      if new.kind = 'near_stay_changed' then raise exception 'near alert insert failed'; end if;
      return new;
    end $$`)
  await db.execute(sql`
    create trigger test_fail_near_alert before insert on alert
    for each row execute function test_fail_near_alert()`)
  return {
    heal: async () => {
      await db.execute(sql`drop trigger test_fail_near_alert on alert`)
      await db.execute(sql`drop function test_fail_near_alert()`)
    },
  }
}

const departureOf = async (stayId: string): Promise<string> => {
  const found = await db.execute(
    sql`select departure_on::text as d from stay where id = ${stayId}`,
  )
  return String(found.rows[0]?.d)
}

describe('near_stay_changed is raised in the apply transaction (review WR-1)', () => {
  test('webhook: a failed raise rolls the apply back (500); the redelivery applies it and raises exactly one alert', async () => {
    const booking = bookingSnapshot()
    const stayId = await createdStay(booking)
    await insertGrant(stayId, SHOWN_AT)
    const moved = changed(booking, { departure: '2027-01-13' }, NEAR)
    const t = testServices(NEAR)
    t.source.seed(moved)
    const broken = await breakNearAlertInsert()

    let first: Beds24WebhookResult
    try {
      first = await receiveBeds24Webhook(
        t.source.webhookRequest(moved.bookingId, WEBHOOK_SECRET),
        t.services,
      )
    } finally {
      await broken.heal()
    }

    expect(first).toEqual({ kind: 'retry_later' })
    expect(await departureOf(stayId)).toBe('2027-01-12')
    const again = await receiveBeds24Webhook(
      t.source.webhookRequest(moved.bookingId, WEBHOOK_SECRET),
      t.services,
    )
    expect(again).toEqual({ kind: 'accepted' })
    expect(await departureOf(stayId)).toBe('2027-01-13')
    expect(await nearAlerts()).toEqual([
      ['urgent', `near_stay_changed:${stayId}:dates_changed`],
    ])
  })

  test('pull: a failed raise fails the pull with nothing applied; the next pull applies it and raises exactly one alert', async () => {
    const booking = bookingSnapshot()
    const stayId = await createdStay(booking)
    await insertGrant(stayId, SHOWN_AT)
    const moved = changed(booking, { status: 'cancelled' }, NEAR)
    const broken = await breakNearAlertInsert()

    try {
      const t = testServices(NEAR)
      t.source.seed(moved)
      await expect(pullJob(t.services)).rejects.toThrow()
    } finally {
      await broken.heal()
    }

    expect(await nearAlerts()).toEqual([])
    await pullOnce(moved, LATER)
    expect(await nearAlerts()).toEqual([
      ['urgent', `near_stay_changed:${stayId}:cancelled`],
    ])
  })

  test('the webhook and the pull applying the same change give one alert', async () => {
    const booking = bookingSnapshot()
    const stayId = await createdStay(booking)
    await insertGrant(stayId, SHOWN_AT)
    const moved = changed(booking, { roomId: A11_ROOM }, NEAR)
    const t = testServices(NEAR)
    t.source.seed(moved)

    await receiveBeds24Webhook(
      t.source.webhookRequest(moved.bookingId, WEBHOOK_SECRET),
      t.services,
    )
    await pullOnce(moved, LATER)

    const all = (await alertRows()).filter(
      (r) => r.kind === 'near_stay_changed',
    )
    expect(all.map((r) => r.dedupeKey)).toEqual([
      `near_stay_changed:${stayId}:room_moved`,
    ])
  })
})

describe('"shown" is judged over every grant of the door (review WR-3)', () => {
  test('a near date change replaces the shown grant; a later cancellation still raises', async () => {
    const booking = bookingSnapshot()
    const stayId = await createdStay(booking)
    await insertGrant(stayId, SHOWN_AT)
    const longer = changed(booking, { departure: '2027-01-13' }, NEAR)
    await pullOnce(longer, NEAR)
    // What the reconciler does next: the shown grant is revoked and replaced by an unshown one with the new window
    // (same door, same PIN).
    const replacementId = newId()
    await db.execute(sql`
      update access_grant set status = 'revoked', revoke_reason = 'dates_changed', revoked_at = ${LATER.toISOString()}
      where stay_id = ${stayId}`)
    await db.execute(sql`
      insert into access_grant (id, stay_id, access_point_id, apartment_id, replaces_grant_id, provider_key_name,
        starts_at, ends_at, status, confirmed_at)
      select ${replacementId}, stay_id, access_point_id, apartment_id, id, ${`aptm-t-${replacementId}`},
        ${CHECK_IN.toISOString()}, ${'2027-01-13T09:00:00Z'}, 'confirmed', ${LATER.toISOString()}
      from access_grant where stay_id = ${stayId}`)
    // After the old grant's window ended, inside the replacement's.
    const cancelAt = new Date('2027-01-12T10:00:00Z')

    await pullOnce(changed(longer, { status: 'cancelled' }, cancelAt), cancelAt)

    expect((await nearAlerts()).map(([, key]) => key).sort()).toEqual([
      `near_stay_changed:${stayId}:cancelled`,
      `near_stay_changed:${stayId}:dates_changed`,
    ])
  })
})

describe('the departure clean-up waits for delivery (review WR-2)', () => {
  test('a retroactive departure-shortening change stays open until delivered, then closes on the next clean-up', async () => {
    const booking = bookingSnapshot({
      arrival: '2027-01-09',
      departure: '2027-01-12',
    })
    const stayId = await createdStay(booking)
    await insertGrant(stayId, SHOWN_AT)
    // On the 11th the owner records that the guest left on the 10th.
    const dayAfter = new Date('2027-01-11T10:00:00Z')
    await pullOnce(
      changed(booking, { departure: '2027-01-10' }, dayAfter),
      dayAfter,
    )
    const raised = (await openRows()).find(
      (r) => r.kind === 'near_stay_changed',
    )
    if (raised === undefined) throw new Error('alert not raised')

    expect(await resolveDepartedStayEventAlerts(db, dayAfter)).toBe(0)
    expect(await nearAlerts()).toHaveLength(1)

    await recordDelivery(
      db,
      raised.id,
      [{ channel: 'telegram', error: null }],
      dayAfter,
    )
    expect(await resolveDepartedStayEventAlerts(db, LATER_DAY)).toBe(1)
    expect(await nearAlerts()).toEqual([])
  })
})
