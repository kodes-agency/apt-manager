// The alerts repo against a real Postgres: raising with the one-open-alert-per-key guard (also under concurrency),
// upgrading in place, resolving, acknowledging and delivery bookkeeping. The due lists, the admin list and the purge
// are in repo-lists.db.test.ts.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { newId } from '#/shared/ids'
import { alert } from './schema'
import type { AlertDraft } from './model/build-alert'
import {
  acknowledgeAlert,
  findAlert,
  listAlertsDueForSend,
  raiseAlert,
  recordDelivery,
  resolveAlertsByDedupeKey,
  resolveAlertsOfKindsExcept,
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
