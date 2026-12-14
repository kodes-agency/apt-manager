// The alerts repo against a real Postgres: the due lists, the open and admin lists, the counts, the purge and the
// schema guard on rows read back.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { newId } from '#/shared/ids'
import { alert } from './schema'
import type { AlertDraft } from './model/build-alert'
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
} from './repo'
import {
  db,
  T0,
  minutesAfter,
  stayRef,
  draftFor,
  unconfirmed,
  revokeUnverified,
  heldCode,
  batteryLow,
  NETWORK_ERROR,
  raised,
  allRows,
} from './repo.test-support'

beforeEach(async () => {
  await db.delete(alert)
})

afterAll(async () => {
  await db.delete(alert)
  await db.$client.end()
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
