// The alerts repo against a real Postgres: raising with the one-open-alert-per-key guard (also under concurrency),
// upgrading in place, resolving, acknowledging, delivery bookkeeping, the due lists and the admin list.
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, beforeEach, describe, expect, inject, test } from 'vitest'
import { newId } from '#/shared/ids'
import { alert } from './schema'
import { buildAlert } from './model/build-alert'
import type { AlertContext, AlertDraft } from './model/build-alert'
import type { AlertSubject, StayRef } from './model/alert-subject'
import {
  acknowledgeAlert,
  countUndeliveredAlerts,
  findAlert,
  listAlertsDueForRepeat,
  listAlertsDueForSend,
  listOpenAlerts,
  listOpenAlertsForSubject,
  nextAlertCursor,
  purgeResolvedAlertsBefore,
  raiseAlert,
  recordDelivery,
  resolveAlertsByDedupeKey,
  resolveAlertsOfKindsExcept,
} from './repo'

const db = drizzle(inject('databaseUrl'))

const ADMIN_ORIGIN = 'https://app.example.test'
const CONTEXT: AlertContext = Object.freeze({
  adminOrigin: ADMIN_ORIGIN,
  now: new Date('2026-12-10T08:00:00Z'),
  linkFailureUrgentHours: 72,
})
const T0 = new Date('2026-12-10T08:00:00.000Z')
const minutesAfter = (start: Date, minutes: number): Date =>
  new Date(start.getTime() + minutes * 60_000)

function stayRef(): StayRef {
  return {
    id: newId(),
    beds24BookingId: 81_000_001,
    apartmentCode: 'A10',
    arrivalOn: '2026-12-20',
    departureOn: '2026-12-23',
  }
}

function draftFor(subject: AlertSubject): AlertDraft {
  const built = buildAlert(subject, CONTEXT)
  if (!built.ok) throw new Error(`test subject refused: ${built.error.reason}`)
  return built.value
}

const unconfirmed = (stay: StayRef = stayRef()): AlertDraft =>
  draftFor({ kind: 'code_unconfirmed', stay })
const revokeUnverified = (stay: StayRef, overlaps: boolean): AlertDraft =>
  draftFor({ kind: 'revoke_unverified', stay, overlapsAnotherStay: overlaps })
const heldCode = (stay: StayRef, overlaps: boolean): AlertDraft =>
  draftFor({ kind: 'held_code', stay, overlapsAnotherStay: overlaps })
const batteryLow = (code = 'A10'): AlertDraft =>
  draftFor({ kind: 'battery_low', apartmentCode: code, device: 'lock' })

const NETWORK_ERROR = { kind: 'network', detail: 'timed out' } as const

beforeEach(async () => {
  await db.delete(alert)
})

afterAll(async () => {
  await db.delete(alert)
  await db.$client.end()
})

async function raised(draft: AlertDraft, now: Date = T0) {
  const outcome = await raiseAlert(db, draft, now)
  return outcome.alert
}

async function allRows() {
  return db.select().from(alert)
}

describe('raiseAlert', () => {
  test('inserts an open alert with the draft fields and nothing delivered', async () => {
    const draft = unconfirmed()

    const outcome = await raiseAlert(db, draft, T0)

    expect(outcome.kind).toBe('created')
    expect(outcome.alert).toMatchObject({
      kind: 'code_unconfirmed',
      severity: 'urgent',
      repeats: 1,
      dedupeKey: draft.dedupeKey,
      subject: { type: 'stay', id: draft.subjectId },
      title: draft.title,
      body: draft.body,
      telegramSentAt: null,
      emailSentAt: null,
      lastSentAt: null,
      deliveryError: null,
      acknowledgedAt: null,
      resolvedAt: null,
      createdAt: T0,
    })
  })

  test('a second raise of the same key changes nothing and keeps one row', async () => {
    const draft = unconfirmed()
    const first = await raised(draft)

    const again = await raiseAlert(db, draft, minutesAfter(T0, 5))

    expect(again.kind).toBe('unchanged')
    expect(again.alert).toEqual(first)
    expect(await allRows()).toHaveLength(1)
  })

  test('different keys are separate alerts', async () => {
    await raised(unconfirmed())
    await raised(unconfirmed())
    expect(await allRows()).toHaveLength(2)
  })

  test('upgrades the open row in place and keeps what was already sent', async () => {
    const stay = stayRef()
    const open = await raised(revokeUnverified(stay, false))
    expect(open).toMatchObject({ severity: 'normal', repeats: 0 })
    await recordDelivery(db, open.id, [{ channel: 'email', error: null }], T0)

    const outcome = await raiseAlert(
      db,
      revokeUnverified(stay, true),
      minutesAfter(T0, 5),
    )

    expect(outcome.kind).toBe('upgraded')
    expect(outcome.alert).toMatchObject({
      id: open.id,
      severity: 'urgent',
      repeats: 2,
      emailSentAt: T0,
      telegramSentAt: null,
      updatedAt: minutesAfter(T0, 5),
    })
    expect(await allRows()).toHaveLength(1)
  })

  test('an upgrade also stores the new title and body', async () => {
    const stay = stayRef()
    const open = await raised(heldCode(stay, false))
    expect(open.body).not.toContain('overlaps another stay')
    const worse = heldCode(stay, true)

    const outcome = await raiseAlert(db, worse, minutesAfter(T0, 5))

    expect(outcome.kind).toBe('upgraded')
    expect(outcome.alert).toMatchObject({
      id: open.id,
      repeats: 2,
      title: worse.title,
      body: worse.body,
    })
    expect(outcome.alert.body).toContain('overlaps another stay')
  })

  test('a text change without a severity change updates the stored text and is not sent again', async () => {
    const stale = (minutes: number): AlertDraft =>
      draftFor({
        kind: 'job_stale',
        job: 'daily-checks',
        minutesSinceSuccess: minutes,
      })
    const open = await raised(stale(1500))
    await recordDelivery(db, open.id, [{ channel: 'email', error: null }], T0)

    const outcome = await raiseAlert(db, stale(1505), minutesAfter(T0, 5))

    expect(outcome.kind).toBe('unchanged')
    expect(outcome.alert).toMatchObject({
      id: open.id,
      body: stale(1505).body,
      emailSentAt: T0,
      updatedAt: minutesAfter(T0, 5),
    })
    expect(await listAlertsDueForSend(db)).toEqual([])
  })

  test('never downgrades an open alert', async () => {
    const stay = stayRef()
    const open = await raised(heldCode(stay, true))

    const outcome = await raiseAlert(db, heldCode(stay, false), T0)

    expect(outcome.kind).toBe('unchanged')
    expect(outcome.alert).toMatchObject({
      id: open.id,
      severity: 'urgent',
      repeats: 2,
    })
  })

  test('after a resolve the same key raises a new row', async () => {
    const draft = unconfirmed()
    const first = await raised(draft)
    await resolveAlertsByDedupeKey(db, draft.dedupeKey, minutesAfter(T0, 1))

    const outcome = await raiseAlert(db, draft, minutesAfter(T0, 2))

    expect(outcome.kind).toBe('created')
    expect(outcome.alert.id).not.toBe(first.id)
    expect(await allRows()).toHaveLength(2)
  })

  test('concurrent raises of one key produce one row and one creation', async () => {
    const draft = unconfirmed()

    const outcomes = await Promise.all(
      Array.from({ length: 8 }, () => raiseAlert(db, draft, T0)),
    )

    expect(await allRows()).toHaveLength(1)
    expect(outcomes.filter((o) => o.kind === 'created')).toHaveLength(1)
    expect(new Set(outcomes.map((o) => o.alert.id)).size).toBe(1)
  })

  test('concurrent raises of a normal and an urgent draft end urgent', async () => {
    const stay = stayRef()

    await Promise.all([
      raiseAlert(db, revokeUnverified(stay, false), T0),
      raiseAlert(db, revokeUnverified(stay, true), T0),
      raiseAlert(db, revokeUnverified(stay, false), T0),
      raiseAlert(db, revokeUnverified(stay, true), T0),
    ])

    const rows = await allRows()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ severity: 'urgent', repeats: 2 })
  })

  test('a raise and a resolve racing never leave two open rows', async () => {
    const draft = unconfirmed()
    await raised(draft)

    await Promise.all([
      raiseAlert(db, draft, T0),
      resolveAlertsByDedupeKey(db, draft.dedupeKey, T0),
      raiseAlert(db, draft, T0),
    ])

    const open = (await allRows()).filter((row) => row.resolvedAt === null)
    expect(open.length).toBeLessThanOrEqual(1)
  })

  test('rolls back with the caller transaction', async () => {
    const draft = unconfirmed()

    await db
      .transaction(async (tx) => {
        await raiseAlert(tx, draft, T0)
        throw new Error('flow failed')
      })
      .catch(() => undefined)

    expect(await allRows()).toHaveLength(0)
  })
})

describe('resolveAlertsByDedupeKey', () => {
  test('closes the open alert at the given time and reports the count', async () => {
    const draft = unconfirmed()
    const open = await raised(draft)

    const count = await resolveAlertsByDedupeKey(
      db,
      draft.dedupeKey,
      minutesAfter(T0, 3),
    )

    expect(count).toBe(1)
    expect(await findAlert(db, open.id)).toMatchObject({
      resolvedAt: minutesAfter(T0, 3),
    })
  })

  test('is a no-op for a key with no open alert or one already resolved', async () => {
    const draft = unconfirmed()
    await raised(draft)
    await resolveAlertsByDedupeKey(db, draft.dedupeKey, T0)

    expect(await resolveAlertsByDedupeKey(db, draft.dedupeKey, T0)).toBe(0)
    expect(await resolveAlertsByDedupeKey(db, 'nothing:here', T0)).toBe(0)
  })
})

describe('resolveAlertsOfKindsExcept', () => {
  test('closes open alerts of the kinds whose key is no longer reported', async () => {
    const stillReported = unconfirmed()
    const gone = unconfirmed()
    const otherKind = batteryLow()
    await raised(stillReported)
    await raised(gone)
    await raised(otherKind)

    const count = await resolveAlertsOfKindsExcept(
      db,
      ['code_unconfirmed'],
      [stillReported.dedupeKey],
      minutesAfter(T0, 1),
    )

    expect(count).toBe(1)
    const open = (await allRows()).filter((row) => row.resolvedAt === null)
    expect(open.map((row) => row.dedupeKey).sort()).toEqual(
      [stillReported.dedupeKey, otherKind.dedupeKey].sort(),
    )
  })

  test('with nothing reported it closes every open alert of those kinds', async () => {
    await raised(unconfirmed())
    await raised(unconfirmed())
    await raised(batteryLow())

    const count = await resolveAlertsOfKindsExcept(
      db,
      ['code_unconfirmed'],
      [],
      T0,
    )

    expect(count).toBe(2)
  })

  test('with no kinds it does nothing', async () => {
    await raised(unconfirmed())
    expect(await resolveAlertsOfKindsExcept(db, [], [], T0)).toBe(0)
    expect(
      (await allRows()).filter((row) => row.resolvedAt === null),
    ).toHaveLength(1)
  })
})

describe('acknowledgeAlert', () => {
  test('records the time and keeps the first time on a second tap', async () => {
    const open = await raised(unconfirmed())

    const first = await acknowledgeAlert(db, open.id, minutesAfter(T0, 4))
    const second = await acknowledgeAlert(db, open.id, minutesAfter(T0, 9))

    expect(first?.acknowledgedAt).toEqual(minutesAfter(T0, 4))
    expect(second?.acknowledgedAt).toEqual(minutesAfter(T0, 4))
  })

  test('returns null for an unknown or already resolved alert', async () => {
    const draft = unconfirmed()
    const open = await raised(draft)
    await resolveAlertsByDedupeKey(db, draft.dedupeKey, T0)

    expect(await acknowledgeAlert(db, open.id, T0)).toBeNull()
    expect(await acknowledgeAlert(db, newId(), T0)).toBeNull()
  })
})

describe('recordDelivery', () => {
  test('stores sent times and the last send, with no error', async () => {
    const open = await raised(unconfirmed())

    const after = await recordDelivery(
      db,
      open.id,
      [
        { channel: 'telegram', error: null },
        { channel: 'email', error: null },
      ],
      minutesAfter(T0, 1),
    )

    expect(after).toMatchObject({
      telegramSentAt: minutesAfter(T0, 1),
      emailSentAt: minutesAfter(T0, 1),
      lastSentAt: minutesAfter(T0, 1),
      deliveryError: null,
    })
  })

  test('keeps a failure per channel without holding back the other channel', async () => {
    const open = await raised(unconfirmed())

    const after = await recordDelivery(
      db,
      open.id,
      [
        { channel: 'telegram', error: NETWORK_ERROR },
        { channel: 'email', error: null },
      ],
      T0,
    )

    expect(after).toMatchObject({
      telegramSentAt: null,
      emailSentAt: T0,
      deliveryError: 'telegram: network',
    })
  })

  test('a later repeat does not move the first sent time and clears that failure', async () => {
    const open = await raised(unconfirmed())
    await recordDelivery(
      db,
      open.id,
      [{ channel: 'telegram', error: NETWORK_ERROR }],
      T0,
    )
    await recordDelivery(
      db,
      open.id,
      [{ channel: 'telegram', error: null }],
      minutesAfter(T0, 5),
    )

    const after = await recordDelivery(
      db,
      open.id,
      [{ channel: 'telegram', error: null }],
      minutesAfter(T0, 15),
    )

    expect(after).toMatchObject({
      telegramSentAt: minutesAfter(T0, 5),
      lastSentAt: minutesAfter(T0, 15),
      deliveryError: null,
    })
  })

  test('returns null for an unknown alert', async () => {
    expect(await recordDelivery(db, newId(), [], T0)).toBeNull()
  })
})

describe('listAlertsDueForSend', () => {
  test('lists new urgent and normal alerts, oldest first', async () => {
    const normal = await raised(batteryLow(), T0)
    const urgent = await raised(unconfirmed(), minutesAfter(T0, 1))

    const due = await listAlertsDueForSend(db)

    expect(due.map((a) => a.id)).toEqual([normal.id, urgent.id])
  })

  test('skips an alert every channel of its severity has reached', async () => {
    const urgent = await raised(unconfirmed())
    const normal = await raised(batteryLow())
    await recordDelivery(
      db,
      urgent.id,
      [
        { channel: 'telegram', error: null },
        { channel: 'email', error: null },
      ],
      T0,
    )
    await recordDelivery(db, normal.id, [{ channel: 'email', error: null }], T0)

    expect(await listAlertsDueForSend(db)).toEqual([])
  })

  test('keeps an alert due while a channel has not delivered', async () => {
    const urgent = await raised(unconfirmed())
    await recordDelivery(
      db,
      urgent.id,
      [
        { channel: 'telegram', error: null },
        { channel: 'email', error: NETWORK_ERROR },
      ],
      T0,
    )

    const due = await listAlertsDueForSend(db)

    expect(due.map((a) => a.id)).toEqual([urgent.id])
  })

  test('a normal alert upgraded to urgent is due again for Telegram', async () => {
    const stay = stayRef()
    const open = await raised(revokeUnverified(stay, false))
    await recordDelivery(db, open.id, [{ channel: 'email', error: null }], T0)
    expect(await listAlertsDueForSend(db)).toEqual([])

    await raiseAlert(db, revokeUnverified(stay, true), T0)

    expect((await listAlertsDueForSend(db)).map((a) => a.id)).toEqual([open.id])
  })

  test('skips resolved alerts', async () => {
    const draft = unconfirmed()
    await raised(draft)
    await resolveAlertsByDedupeKey(db, draft.dedupeKey, T0)

    expect(await listAlertsDueForSend(db)).toEqual([])
  })
})

describe('listAlertsDueForRepeat', () => {
  const REPEAT_MINUTES = 10

  async function sent(draft: AlertDraft, at: Date = T0) {
    const open = await raised(draft)
    await recordDelivery(
      db,
      open.id,
      [
        { channel: 'telegram', error: null },
        { channel: 'email', error: null },
      ],
      at,
    )
    return open
  }

  const dueIds = async (now: Date) =>
    (await listAlertsDueForRepeat(db, now, REPEAT_MINUTES)).map((a) => a.id)

  test('is due exactly when the repeat interval has passed since the last send', async () => {
    const open = await sent(unconfirmed())

    expect(await dueIds(minutesAfter(T0, 9))).toEqual([])
    expect(await dueIds(minutesAfter(T0, 10))).toEqual([open.id])
  })

  test('a mode 1 alert stops repeating once acknowledged', async () => {
    const open = await sent(unconfirmed())
    await acknowledgeAlert(db, open.id, minutesAfter(T0, 2))

    expect(await dueIds(minutesAfter(T0, 30))).toEqual([])
  })

  test('a mode 2 alert keeps repeating after acknowledge, until resolved', async () => {
    const draft = heldCode(stayRef(), true)
    const open = await sent(draft)
    await acknowledgeAlert(db, open.id, minutesAfter(T0, 2))

    expect(await dueIds(minutesAfter(T0, 30))).toEqual([open.id])

    await resolveAlertsByDedupeKey(db, draft.dedupeKey, minutesAfter(T0, 31))
    expect(await dueIds(minutesAfter(T0, 60))).toEqual([])
  })

  test('never repeats a once-only urgent alert or a normal alert', async () => {
    await sent(draftFor({ kind: 'stay_unassigned', stay: stayRef() }))
    await sent(batteryLow())

    expect(await dueIds(minutesAfter(T0, 600))).toEqual([])
  })

  test('an alert never sent is a first send, not a repeat', async () => {
    await raised(unconfirmed())
    expect(await dueIds(minutesAfter(T0, 600))).toEqual([])
  })

  test('a failed repeat leaves the alert due, a delivered one moves it on', async () => {
    const open = await sent(unconfirmed())
    await recordDelivery(
      db,
      open.id,
      [{ channel: 'telegram', error: NETWORK_ERROR }],
      minutesAfter(T0, 10),
    )
    expect(await dueIds(minutesAfter(T0, 11))).toEqual([open.id])

    await recordDelivery(
      db,
      open.id,
      [{ channel: 'telegram', error: null }],
      minutesAfter(T0, 11),
    )
    expect(await dueIds(minutesAfter(T0, 15))).toEqual([])
    expect(await dueIds(minutesAfter(T0, 21))).toEqual([open.id])
  })

  test('refuses a repeat interval that is not a positive whole number', async () => {
    await expect(listAlertsDueForRepeat(db, T0, 0)).rejects.toThrow(/Repeat/)
  })
})

describe('listOpenAlertsForSubject', () => {
  test("lists one subject's open alerts, urgent first, then newest", async () => {
    const stay = stayRef()
    const urgentOld = await raised(heldCode(stay, false), T0)
    const urgentNew = await raised(unconfirmed(stay), minutesAfter(T0, 1))
    const normalNewest = await raised(
      revokeUnverified(stay, false),
      minutesAfter(T0, 2),
    )
    const resolvedDraft = draftFor({ kind: 'code_failed', stay })
    await raised(resolvedDraft, minutesAfter(T0, 3))
    await resolveAlertsByDedupeKey(db, resolvedDraft.dedupeKey, T0)
    await raised(unconfirmed(), minutesAfter(T0, 4))
    await raised(batteryLow(), minutesAfter(T0, 5))

    const listed = await listOpenAlertsForSubject(db, {
      type: 'stay',
      id: stay.id,
    })

    expect(listed.map((a) => a.id)).toEqual([
      urgentNew.id,
      urgentOld.id,
      normalNewest.id,
    ])
  })
})

describe('listOpenAlerts', () => {
  test('lists open alerts newest first and leaves out resolved ones', async () => {
    const old = await raised(batteryLow('A11'), T0)
    const resolvedDraft = unconfirmed()
    await raised(resolvedDraft, minutesAfter(T0, 1))
    await resolveAlertsByDedupeKey(db, resolvedDraft.dedupeKey, T0)
    const recent = await raised(unconfirmed(), minutesAfter(T0, 2))

    const page = await listOpenAlerts(db, { limit: 10 })

    expect(page.map((a) => a.id)).toEqual([recent.id, old.id])
  })

  test('pages with a cursor without gaps or repeats', async () => {
    const ids: string[] = []
    for (let i = 0; i < 5; i += 1) {
      ids.unshift((await raised(unconfirmed(), minutesAfter(T0, i))).id)
    }

    const first = await listOpenAlerts(db, { limit: 2 })
    const second = await listOpenAlerts(db, {
      limit: 2,
      before: nextAlertCursor(first),
    })
    const third = await listOpenAlerts(db, {
      limit: 2,
      before: nextAlertCursor(second),
    })

    expect([...first, ...second, ...third].map((a) => a.id)).toEqual(ids)
    expect(third).toHaveLength(1)
  })

  test('pages through alerts created in the same instant', async () => {
    for (let i = 0; i < 3; i += 1) await raised(unconfirmed(), T0)

    const first = await listOpenAlerts(db, { limit: 2 })
    const second = await listOpenAlerts(db, {
      limit: 2,
      before: nextAlertCursor(first),
    })

    expect(new Set([...first, ...second].map((a) => a.id)).size).toBe(3)
  })

  test('has no cursor for an empty page', async () => {
    expect(nextAlertCursor([])).toBeUndefined()
  })

  test('refuses a limit that is not a positive whole number', async () => {
    await expect(listOpenAlerts(db, { limit: 0 })).rejects.toThrow(/limit/)
    await expect(listOpenAlerts(db, { limit: 1.5 })).rejects.toThrow(/limit/)
  })

  test('caps the page size', async () => {
    for (let i = 0; i < 3; i += 1) await raised(unconfirmed(), T0)
    const page = await listOpenAlerts(db, { limit: 1_000_000 })
    expect(page).toHaveLength(3)
  })

  test('refuses a row whose subject is free text, naming the alert and never the text', async () => {
    const id = newId()
    await db.insert(alert).values({
      id,
      kind: 'code_unconfirmed',
      severity: 'urgent',
      dedupeKey: 'hand-edited',
      subjectType: 'stay',
      subjectId: 'Ivan Petrov',
      title: 't',
      body: 'b',
    })

    const read = listOpenAlerts(db, { limit: 10 })

    await expect(read).rejects.toThrow(id)
    await expect(read).rejects.not.toThrow(/Ivan/)
  })

  test('reads subjects of every type back as validated references', async () => {
    const samples: readonly AlertDraft[] = [
      unconfirmed(),
      draftFor({
        kind: 'job_stale',
        job: 'pull-bookings',
        minutesSinceSuccess: 40,
      }),
      draftFor({ kind: 'unknown_room', roomId: 761531 }),
      draftFor({ kind: 'times_not_set' }),
      draftFor({ kind: 'sync_failing', source: 'pull' }),
      batteryLow(),
    ]
    for (const draft of samples) await raised(draft)

    const page = await listOpenAlerts(db, { limit: 20 })

    expect(page.map((a) => a.subject?.type).sort()).toEqual(
      ['apartment', 'integration', 'integration', 'job', 'room', 'stay'].sort(),
    )
  })
})

describe('findAlert', () => {
  test('returns the alert, or null for an unknown id', async () => {
    const open = await raised(unconfirmed())

    expect(await findAlert(db, open.id)).toEqual(open)
    expect(await findAlert(db, newId())).toBeNull()
  })
})

describe('countUndeliveredAlerts', () => {
  test('counts open alerts where delivery failed and no channel ever reached the owner', async () => {
    const stuck = await raised(unconfirmed())
    const partlyDelivered = await raised(unconfirmed())
    await raised(unconfirmed())
    await recordDelivery(
      db,
      stuck.id,
      [
        { channel: 'telegram', error: NETWORK_ERROR },
        { channel: 'email', error: NETWORK_ERROR },
      ],
      T0,
    )
    await recordDelivery(
      db,
      partlyDelivered.id,
      [
        { channel: 'telegram', error: NETWORK_ERROR },
        { channel: 'email', error: null },
      ],
      T0,
    )

    expect(await countUndeliveredAlerts(db)).toBe(1)
  })

  test('does not count a resolved alert', async () => {
    const draft = unconfirmed()
    const open = await raised(draft)
    await recordDelivery(
      db,
      open.id,
      [{ channel: 'telegram', error: NETWORK_ERROR }],
      T0,
    )
    await resolveAlertsByDedupeKey(db, draft.dedupeKey, T0)

    expect(await countUndeliveredAlerts(db)).toBe(0)
  })
})

describe('purgeResolvedAlertsBefore', () => {
  test('deletes only alerts resolved before the cutoff', async () => {
    const oldDraft = unconfirmed()
    const recentDraft = unconfirmed()
    const open = await raised(unconfirmed())
    await raised(oldDraft)
    await raised(recentDraft)
    await resolveAlertsByDedupeKey(db, oldDraft.dedupeKey, T0)
    await resolveAlertsByDedupeKey(
      db,
      recentDraft.dedupeKey,
      minutesAfter(T0, 60),
    )

    const count = await purgeResolvedAlertsBefore(db, minutesAfter(T0, 30))

    expect(count).toBe(1)
    expect(await allRows()).toHaveLength(2)
    expect(await findAlert(db, open.id)).not.toBeNull()
  })
})

describe('the schema guard', () => {
  test('two open rows with one dedupe key are refused by the database itself', async () => {
    await raised(unconfirmed())
    const existing = (await allRows()).at(0)
    if (existing === undefined) throw new Error('expected a row')

    const duplicate = db.insert(alert).values({ ...existing, id: newId() })

    await expect(duplicate).rejects.toThrow()
  })
})

describe('reading a row whose subject was edited by hand', () => {
  async function insertWithSubject(
    subjectType: string,
    subjectId: string,
  ): Promise<string> {
    const draft = unconfirmed()
    const id = newId()
    await db.insert(alert).values({
      id,
      kind: draft.kind,
      severity: draft.severity,
      repeats: draft.repeats,
      dedupeKey: `hand:${id}`,
      subjectType,
      subjectId,
      title: draft.title,
      body: draft.body,
    })
    return id
  }

  test.each([
    ['apartment', 'Ivanov:hub'],
    ['integration', 'switchbot:device:8503070001'],
    ['stay', 'k7Qx2-AbC_9fGh1JkLmNoPqRsTuVwXyZ0123456789a'],
  ])(
    'refuses a %s subject id that is not the shape the app writes',
    async (type, subjectId) => {
      const id = await insertWithSubject(type, subjectId)

      const read = findAlert(db, id)

      await expect(read).rejects.toThrow(/subject id/)
      await expect(read).rejects.not.toThrow(subjectId)
    },
  )

  test('reads a subject id of each shape the app writes', async () => {
    const id = await insertWithSubject(
      'integration',
      'switchbot:device:E7A1F0A2B3C4',
    )
    expect((await findAlert(db, id))?.subject).toEqual({
      type: 'integration',
      id: 'switchbot:device:E7A1F0A2B3C4',
    })
  })
})
