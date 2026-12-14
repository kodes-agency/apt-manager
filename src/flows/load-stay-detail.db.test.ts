// The owner's stay page against a real Postgres: the facts and statuses, masked guests, which code the guest sees now
// (decision 118), the open alerts, the audited register and the ready code message. No ID value, PIN or name in logs.
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { createFakeAccessProvider } from '#/integrations/fakes/access-provider'
import { buildAlert } from '#/modules/alerts'
import { raiseAlert } from '#/modules/alerts/index.server'
import type { AlertSubject } from '#/modules/alerts'
import {
  DAY_BEFORE,
  DEV_A10,
  TIMES,
  auditRows,
  captureLogs,
  cipher,
  completeCheckIn,
  confirmCodes,
  db,
  insertPoint,
  insertStay,
  minutesAfter,
  onlyGrant,
  setGrantStatus,
} from './access-flows.test-support'
import {
  ADMIN_ORIGIN,
  addConfirmedGuest,
  insertRegistration,
  insertLink,
  resetAlertTables,
  setGuestCounts,
  setLeadName,
} from './alert-flows.test-support'
import {
  loadCodeMessage,
  loadStayDetail,
  viewGuestRegister,
} from './load-stay-detail'

const NOW = minutesAfter(DAY_BEFORE, 30)
const FAKE_NAME = 'Testina Fakeova'
const deps = {
  db,
  cipher,
  now: () => NOW,
  stayTimes: TIMES,
  accessConfigured: true,
  rowHashKey: new Uint8Array(32).fill(9),
}
/** The made-up guest addConfirmedGuest stores (alert test support). */
const GUEST_SECRETS = [
  'Тестов',
  'Петров',
  '8503070001',
  '987654321',
  '2020-05-01',
]

async function raise(subject: AlertSubject): Promise<void> {
  const built = buildAlert(subject, {
    now: NOW,
    adminOrigin: ADMIN_ORIGIN,
    linkFailureUrgentHours: 72,
  })
  if (!built.ok) throw new Error('test alert refused')
  await raiseAlert(db, built.value, NOW)
}

const refOf = (stay: { id: string; bookingId: number }) => ({
  id: stay.id,
  beds24BookingId: stay.bookingId,
  apartmentCode: 'A10',
  arrivalOn: '2027-01-10',
  departureOn: '2027-01-12',
})

async function loaded(stayId: string) {
  const detail = await loadStayDetail(stayId, deps)
  if (detail === null) throw new Error('stay not found')
  return detail
}

beforeEach(resetAlertTables)
afterAll(async () => {
  await resetAlertTables()
  await db.$client.end()
})

test('an unknown stay is null', async () => {
  expect(
    await loadStayDetail('019b0000-0000-7000-8000-00000000dead', deps),
  ).toBeNull()
})

describe('the stay', () => {
  test('facts with the effective times, the override sides and the lead name', async () => {
    const lateOut = new Date('2027-01-12T12:00:00Z')
    const stay = await insertStay({ checkOutAt: lateOut })
    await setLeadName(stay.id, FAKE_NAME)
    await setGuestCounts(stay.id, 2, 1)

    const detail = await loaded(stay.id)

    expect(detail.stay).toMatchObject({
      id: stay.id,
      shortId: stay.bookingId.toString(36),
      apartmentCode: 'A10',
      status: 'confirmed',
      checkInAt: '2027-01-10T13:00:00.000Z',
      checkOutAt: lateOut.toISOString(),
      overridden: { checkIn: false, checkOut: true },
      numAdult: 2,
      numChild: 1,
      leadName: FAKE_NAME,
      noShow: null,
    })
    expect(detail.can).toMatchObject({
      release: true,
      markNoShow: true,
      clearNoShow: false,
      clearTimeOverride: true,
      newDoorCode: true,
      markCodeSentByHand: false,
    })
  })

  test('the link and its state', async () => {
    const stay = await insertStay()
    await insertLink(stay.id, { writtenAt: NOW, firstOpenedAt: NOW })
    const detail = await loaded(stay.id)
    expect(detail.link).toMatchObject({
      state: 'active',
      writtenAt: NOW.toISOString(),
      firstOpenedAt: NOW.toISOString(),
    })
    expect(detail.statuses.link.value).toBe('opened')
  })
})

describe('guests', () => {
  test('a missing night price blocks the stay without planning rows on a read', async () => {
    const stay = await insertStay()
    await addConfirmedGuest(stay.id)
    const detail = await loaded(stay.id)
    expect(detail.statuses.esti).toMatchObject({
      value: 'blocked',
      reason: 'price_missing',
      tone: 'problem',
    })
    expect(detail.statuses.attention).toContain('esti_blocked')
    await db.execute(sql`update apartment set esti_avg_night_price = 100`)
    const ready = await loaded(stay.id)
    expect(ready.statuses.esti.value).toBe('ready')
    expect((await db.execute(sql`select id from registration`)).rows).toEqual(
      [],
    )
  })

  test('show a first name and an initial only; no ID field is in the view', async () => {
    const stay = await insertStay()
    await completeCheckIn(stay.id, NOW)
    await addConfirmedGuest(stay.id)

    const detail = await loaded(stay.id)

    expect(detail.guests).toHaveLength(1)
    expect(detail.guests[0]).toMatchObject({
      maskedName: 'Иван Т.',
      status: 'confirmed',
      citizenshipGroup: null,
    })
    const text = JSON.stringify(detail)
    for (const secret of GUEST_SECRETS) expect(text).not.toContain(secret)
    expect(detail.checkIn?.status).toBe('completed')
  })

  test('the register shows every field and writes one guest_data_viewed row; nothing personal is logged', async () => {
    const stay = await insertStay()
    await addConfirmedGuest(stay.id)
    let register: Awaited<ReturnType<typeof viewGuestRegister>> = null
    const logs = await captureLogs(async () => {
      register = await viewGuestRegister(stay.id, deps)
    })
    expect(register).toHaveLength(1)
    expect(JSON.stringify(register)).toContain('2020-05-01')
    expect(await auditRows()).toEqual([
      { action: 'guest_data_viewed', details: { guestCount: 1 } },
    ])
    for (const secret of GUEST_SECRETS) expect(logs).not.toContain(secret)
  })

  test('the register of an unknown stay is null and audits nothing', async () => {
    expect(
      await viewGuestRegister('019b0000-0000-7000-8000-00000000dead', deps),
    ).toBeNull()
    expect(await auditRows()).toEqual([])
  })
})

describe('door codes', () => {
  test('the confirmed code of a checked-in stay is the one the guest sees; the message holds its PIN', async () => {
    await insertPoint()
    const stay = await insertStay()
    await completeCheckIn(stay.id, DAY_BEFORE)
    await confirmCodes(createFakeAccessProvider({ keypads: { [DEV_A10]: [] } }))
    const grant = await onlyGrant(stay.id)

    const detail = await loaded(stay.id)

    expect(detail.grants).toHaveLength(1)
    expect(detail.grants[0]).toMatchObject({
      id: grant.id,
      accessPointName: 'A10 door',
      apartmentCode: 'A10',
      status: 'confirmed',
      shownToGuest: true,
      canRevokeNow: false,
      canRetry: false,
    })
    expect(JSON.stringify(detail)).not.toContain(grant.pin ?? 'no-pin')
    expect(detail.can.showCodeMessage).toBe(true)
    const message = await loadCodeMessage(stay.id, deps)
    expect(message?.en).toContain(grant.pin ?? 'no-pin')
    expect(message?.bg).toContain(grant.pin ?? 'no-pin')
  })

  test("the owner's copy of the code message names the door in each language", async () => {
    await insertPoint()
    await db.execute(
      sql`update access_point set label = ${JSON.stringify({ en: 'A10 door', bg: 'Врата A10' })}::jsonb`,
    )
    const stay = await insertStay()
    await completeCheckIn(stay.id, DAY_BEFORE)
    await confirmCodes(createFakeAccessProvider({ keypads: { [DEV_A10]: [] } }))
    const pin = (await onlyGrant(stay.id)).pin ?? 'no-pin'

    const message = await loadCodeMessage(stay.id, deps)

    expect(message?.en).toContain(`A10 door: ${pin}`)
    expect(message?.bg).toContain(`Врата A10: ${pin}`)
  })

  test('a code not yet checked in for is not shown to the guest; a failed one can be retried', async () => {
    await insertPoint()
    const stay = await insertStay()
    await confirmCodes(createFakeAccessProvider({ keypads: { [DEV_A10]: [] } }))
    const grant = await onlyGrant(stay.id)
    expect((await loaded(stay.id)).grants[0]?.shownToGuest).toBe(false)

    await setGrantStatus(grant.id, 'failed')
    const detail = await loaded(stay.id)
    expect(detail.grants[0]?.canRetry).toBe(true)
    expect(detail.statuses.doorCode.value).toBe('failed')
    expect(detail.can.showCodeMessage).toBe(false)
    expect(await loadCodeMessage(stay.id, deps)).toBeNull()
  })

  test('a held code can be revoked now', async () => {
    await insertPoint()
    const stay = await insertStay()
    await confirmCodes(createFakeAccessProvider({ keypads: { [DEV_A10]: [] } }))
    const grant = await onlyGrant(stay.id)
    await db.execute(
      sql`update access_grant set revoke_held = true where id = ${grant.id}`,
    )
    const detail = await loaded(stay.id)
    expect(detail.grants[0]?.canRevokeNow).toBe(true)
    expect(detail.statuses.doorCode.value).toBe('held')
  })
})

describe('alerts', () => {
  test('lists the open alerts of the stay, urgent first; a chat send that gave up offers "code sent by hand"', async () => {
    const stay = await insertStay()
    await raise({ kind: 'link_not_opened', stay: refOf(stay) })
    await raise({ kind: 'code_failed', stay: refOf(stay) })
    await raise({ kind: 'code_chat_failed', stay: refOf(stay) })
    const other = await insertStay()
    await raise({ kind: 'link_not_opened', stay: refOf(other) })

    const detail = await loaded(stay.id)

    expect(detail.alerts.map((a) => a.kind)).toEqual([
      'code_failed',
      'code_chat_failed',
      'link_not_opened',
    ])
    expect(detail.alerts[0]?.canAcknowledge).toBe(true)
    expect(detail.alerts[2]?.canAcknowledge).toBe(false)
    expect(detail.can.markCodeSentByHand).toBe(true)
    expect(detail.statuses.attention).toContain('open_alert')
  })
})

describe('owner actions and attention on the stay detail', () => {
  test('an event alert can be resolved by the owner; one a check owns clears by itself', async () => {
    const stay = await insertStay()
    await raise({ kind: 'code_not_working', stay: refOf(stay) })
    await raise({ kind: 'code_failed', stay: refOf(stay) })

    const detail = await loaded(stay.id)

    const byKind = new Map(detail.alerts.map((a) => [a.kind, a]))
    expect(byKind.get('code_not_working')?.canResolve).toBe(true)
    expect(byKind.get('code_failed')?.canResolve).toBe(false)
  })

  test('without SwitchBot no code action is offered', async () => {
    await insertPoint()
    const stay = await insertStay()
    await confirmCodes(createFakeAccessProvider({ keypads: { [DEV_A10]: [] } }))
    const grant = await onlyGrant(stay.id)
    await setGrantStatus(grant.id, 'failed')
    const other = await insertStay({
      arrivalOn: '2027-01-20',
      departureOn: '2027-01-22',
    })

    const off = { ...deps, accessConfigured: false }
    const detail = await loadStayDetail(stay.id, off)
    const quiet = await loadStayDetail(other.id, off)

    expect(detail?.grants[0]?.canRetry).toBe(false)
    expect(detail?.can.newDoorCode).toBe(false)
    expect(quiet?.can.newDoorCode).toBe(false)
    expect((await loaded(other.id)).can.newDoorCode).toBe(true)
  })

  test('the code message writes one code_message_viewed row about the stay; none when there is no code', async () => {
    await insertPoint()
    const stay = await insertStay()
    await completeCheckIn(stay.id, DAY_BEFORE)
    await confirmCodes(createFakeAccessProvider({ keypads: { [DEV_A10]: [] } }))
    const grant = await onlyGrant(stay.id)
    const empty = await insertStay({
      arrivalOn: '2027-01-20',
      departureOn: '2027-01-22',
    })

    expect(await loadCodeMessage(empty.id, deps)).toBeNull()
    expect(await auditRows()).toEqual([])
    expect(await loadCodeMessage(stay.id, deps)).not.toBeNull()

    expect(await auditRows()).toEqual([
      { action: 'code_message_viewed', details: {} },
    ])
    const subject = await db.execute(
      sql`select actor, subject_type, subject_id from audit_log`,
    )
    expect(subject.rows).toEqual([
      { actor: 'owner', subject_type: 'stay', subject_id: stay.id },
    ])
    expect(JSON.stringify(subject.rows)).not.toContain(grant.pin ?? 'no-pin')
  })

  test('a departed stay with guests never entered keeps that, and its open alert, in attention until ЕСТИ has rows reported', async () => {
    await db.execute(sql`update apartment set esti_avg_night_price = 100`)
    const stay = await insertStay({
      arrivalOn: '2027-01-05',
      departureOn: '2027-01-07',
    })
    await setGuestCounts(stay.id, 2)
    const guestId = await addConfirmedGuest(stay.id)
    await completeCheckIn(stay.id, DAY_BEFORE)
    await raise({
      kind: 'code_changed',
      stay: refOf(stay),
      withinProtectionWindow: false,
    })

    const before = await loaded(stay.id)
    expect(before.statuses.checkIn.value).toBe('guests_missing')
    expect(before.statuses.attention).toEqual(['open_alert', 'guests_missing'])

    await insertRegistration(stay.id, guestId, 'exported')
    const reported = await loaded(stay.id)
    expect(reported.statuses.attention).toEqual(['open_alert'])

    await db.execute(sql`delete from registration where stay_id = ${stay.id}`)
    await db.execute(
      sql`update stay set purged_at = now() where id = ${stay.id}`,
    )
    const purged = await loaded(stay.id)
    expect(purged.statuses.attention).toEqual(['open_alert'])
  })
})
