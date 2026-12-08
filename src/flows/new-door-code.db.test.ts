// "New door code" against a real Postgres: the old grant is revoked even when protected, a new grant with another PIN
// replaces it on every door, each door is audited, and a second click or a concurrent change never leaves two live
// grants on one door.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { createFakeAccessProvider } from '#/integrations/fakes/access-provider'
import { isLiveStatus } from '#/modules/access'
import {
  A10_ID,
  CHECK_IN,
  DAY_BEFORE,
  DEV_A10,
  PREFIX,
  SETTINGS,
  TIMES,
  auditRows,
  captureLogs,
  cipher,
  confirmCodes,
  db,
  grantsOf,
  insertPoint,
  insertStay,
  markShown,
  minutesAfter,
  onlyGrant,
  resetTables,
  insertLink,
  reconcileDepsAt,
  sequenceRandom,
  updateStay,
} from './access-flows.test-support'
import { reconcileAccess } from './reconcile-access'
import { revokeDoorCode } from './revoke-door-code'
import { newDoorCodeFlow } from './new-door-code'
import type { NewDoorCodeDeps } from './new-door-code'

const NOW = minutesAfter(DAY_BEFORE, 30)

function deps(over: Partial<NewDoorCodeDeps> = {}): NewDoorCodeDeps {
  return {
    db,
    cipher,
    now: () => NOW,
    settings: SETTINGS,
    stayTimes: TIMES,
    prefix: PREFIX,
    random: sequenceRandom('7351924'),
    ...over,
  }
}

const keypad = () => createFakeAccessProvider({ keypads: { [DEV_A10]: [] } })

beforeEach(resetTables)
afterAll(async () => {
  await resetTables()
  await db.$client.end()
})

describe('newDoorCodeFlow', () => {
  test('revokes the protected, shown code and plans a new one with a new PIN and the next key name; audited', async () => {
    await insertPoint()
    const stay = await insertStay()
    await confirmCodes(keypad())
    const old = await onlyGrant(stay.id)
    await markShown(old.id, DAY_BEFORE)

    const result = await newDoorCodeFlow({ stayId: stay.id }, deps())

    expect(result.ok).toBe(true)
    const grants = await grantsOf(stay.id)
    const retired = grants.find((g) => g.id === old.id)
    const fresh = grants.find((g) => g.id !== old.id)
    expect(retired).toMatchObject({
      status: 'revoking',
      revokeReason: 'new_code',
    })
    expect(fresh).toMatchObject({
      status: 'planned',
      replacesGrantId: old.id,
      startsAt: CHECK_IN,
      apartmentId: A10_ID,
    })
    expect(fresh?.pin).not.toBe(old.pin)
    expect(fresh?.providerKeyName).toMatch(/-2$/)
    expect(await auditRows()).toEqual([
      {
        action: 'door_code_renewed',
        details: {
          apartmentCode: 'A10',
          newGrantId: fresh?.id,
          oldGrantId: old.id,
        },
      },
    ])
  })

  test('renews every door of the stay, each with its own key name', async () => {
    await insertPoint()
    await insertPoint({
      apartmentId: null,
      name: 'Entrance',
      kind: 'building_entrance',
      deviceId: 'dev-entrance',
    })
    const stay = await insertStay()
    await confirmCodes(
      createFakeAccessProvider({
        keypads: { [DEV_A10]: [], 'dev-entrance': [] },
      }),
    )

    const result = await newDoorCodeFlow({ stayId: stay.id }, deps())

    expect(result.ok ? result.value.length : result.error).toBe(2)
    const planned = (await grantsOf(stay.id)).filter(
      (g) => g.status === 'planned',
    )
    expect(new Set(planned.map((g) => g.providerKeyName)).size).toBe(2)
    expect((await auditRows()).map((r) => r.action)).toEqual([
      'door_code_renewed',
      'door_code_renewed',
    ])
  })

  test('a code that was never sent is cancelled, not revoked', async () => {
    await insertPoint()
    const stay = await insertStay()
    const provider = keypad()
    provider.failAlways({ kind: 'hub_offline', detail: 'fake' })
    await confirmCodes(provider)
    const old = await onlyGrant(stay.id)
    expect(old.status).toBe('planned')

    await newDoorCodeFlow({ stayId: stay.id }, deps())

    const retired = (await grantsOf(stay.id)).find((g) => g.id === old.id)
    expect(retired).toMatchObject({
      status: 'cancelled',
      revokeReason: 'new_code',
    })
  })

  test('no live code yet: nothing to renew, nothing written', async () => {
    await insertPoint()
    const stay = await insertStay()

    const result = await newDoorCodeFlow({ stayId: stay.id }, deps())

    expect(result).toEqual({ ok: false, error: 'no_live_grant' })
    expect(await auditRows()).toEqual([])
  })

  test('after "Revoke now", a booking confirmed again gets a code only when the owner asks: "New door code" plans one (A3)', async () => {
    await insertPoint()
    const stay = await insertStay()
    const provider = keypad()
    await confirmCodes(provider)
    const old = await onlyGrant(stay.id)
    await markShown(old.id, DAY_BEFORE)
    await insertLink(stay.id, { held: true })
    await updateStay(stay.id, { status: 'cancelled' })
    await reconcileAccess(
      reconcileDepsAt(provider, minutesAfter(DAY_BEFORE, 20)),
    )
    await revokeDoorCode(
      { stayId: stay.id, grantId: old.id },
      { db, cipher, now: () => NOW, settings: SETTINGS },
    )
    await updateStay(stay.id, { status: 'confirmed' })
    await reconcileAccess(reconcileDepsAt(provider, minutesAfter(NOW, 5)))
    expect(await grantsOf(stay.id)).toHaveLength(1)

    const result = await newDoorCodeFlow(
      { stayId: stay.id },
      deps({ now: () => minutesAfter(NOW, 6) }),
    )

    expect(result.ok).toBe(true)
    const fresh = (await grantsOf(stay.id)).find((g) => g.id !== old.id)
    expect(fresh).toMatchObject({ status: 'planned', replacesGrantId: null })
    expect(fresh?.pin).not.toBe(old.pin)
    expect(await auditRows()).toContainEqual({
      action: 'door_code_renewed',
      details: {
        apartmentCode: 'A10',
        newGrantId: fresh?.id,
        oldGrantId: old.id,
      },
    })
    await confirmCodes(provider, minutesAfter(NOW, 10))
    expect(
      (await grantsOf(stay.id)).find((g) => g.id === fresh?.id)?.status,
    ).toBe('confirmed')
  })

  test('two doors, the entrance revoked by the owner and the apartment door live again: both get new codes (C4)', async () => {
    const entranceId = await insertPoint({
      apartmentId: null,
      name: 'Entrance',
      kind: 'building_entrance',
      deviceId: 'dev-entrance',
      sortOrder: 1,
    })
    await insertPoint()
    const stay = await insertStay()
    const provider = createFakeAccessProvider({
      keypads: { [DEV_A10]: [], 'dev-entrance': [] },
    })
    await confirmCodes(provider)
    for (const g of await grantsOf(stay.id)) await markShown(g.id, DAY_BEFORE)
    await insertLink(stay.id, { held: true })
    await updateStay(stay.id, { status: 'cancelled' })
    await reconcileAccess(
      reconcileDepsAt(provider, minutesAfter(DAY_BEFORE, 20)),
    )
    const entrance = (await grantsOf(stay.id)).find(
      (g) => g.accessPointId === entranceId,
    )
    if (entrance === undefined) throw new Error('no entrance grant')
    await revokeDoorCode(
      { stayId: stay.id, grantId: entrance.id },
      { db, cipher, now: () => NOW, settings: SETTINGS },
    )
    await updateStay(stay.id, { status: 'confirmed' })
    await reconcileAccess(reconcileDepsAt(provider, minutesAfter(NOW, 5)))
    const before = await grantsOf(stay.id)

    const result = await newDoorCodeFlow(
      { stayId: stay.id },
      deps({ now: () => minutesAfter(NOW, 6) }),
    )

    expect(result.ok ? result.value.length : result.error).toBe(2)
    const fresh = (await grantsOf(stay.id)).filter(
      (g) => !before.some((b) => b.id === g.id),
    )
    expect(fresh.map((g) => g.status)).toEqual(['planned', 'planned'])
    const freshEntrance = fresh.find((g) => g.accessPointId === entranceId)
    expect(freshEntrance).toMatchObject({ replacesGrantId: null })
    expect(freshEntrance?.pin).not.toBe(entrance.pin)
    expect(new Set(fresh.map((g) => g.providerKeyName)).size).toBe(2)
    expect(
      (await auditRows()).filter((r) => r.action === 'door_code_renewed'),
    ).toHaveLength(2)
    await confirmCodes(provider, minutesAfter(NOW, 10))
    const after = await grantsOf(stay.id)
    expect(fresh.map((f) => after.find((g) => g.id === f.id)?.status)).toEqual([
      'confirmed',
      'confirmed',
    ])
  })

  test('an owner-revoked door of a stay that is not booked is not renewed', async () => {
    await insertPoint()
    const stay = await insertStay()
    const provider = keypad()
    await confirmCodes(provider)
    const old = await onlyGrant(stay.id)
    await markShown(old.id, DAY_BEFORE)
    await updateStay(stay.id, { status: 'cancelled' })
    await reconcileAccess(
      reconcileDepsAt(provider, minutesAfter(DAY_BEFORE, 20)),
    )
    await revokeDoorCode(
      { stayId: stay.id, grantId: old.id },
      { db, cipher, now: () => NOW, settings: SETTINGS },
    )

    const result = await newDoorCodeFlow({ stayId: stay.id }, deps())

    expect(result).toEqual({ ok: false, error: 'no_live_grant' })
  })

  test('two clicks at once leave exactly one live grant on the door', async () => {
    await insertPoint()
    const stay = await insertStay()
    await confirmCodes(keypad())

    const results = await Promise.all([
      newDoorCodeFlow({ stayId: stay.id }, deps()),
      newDoorCodeFlow(
        { stayId: stay.id },
        deps({ random: sequenceRandom('2648173') }),
      ),
    ])

    expect(results.some((r) => r.ok)).toBe(true)
    results
      .filter((r) => !r.ok)
      .forEach((r) => expect(r).toEqual({ ok: false, error: 'conflict' }))
    const live = (await grantsOf(stay.id)).filter(
      (g) => isLiveStatus(g.status) && !g.revokeHeld,
    )
    expect(live).toHaveLength(1)
  })

  test('a second click later renews the new code: the first replacement, never sent, is cancelled', async () => {
    await insertPoint()
    const stay = await insertStay()
    await confirmCodes(keypad())
    const first = await onlyGrant(stay.id)
    const once = await newDoorCodeFlow({ stayId: stay.id }, deps())

    const again = await newDoorCodeFlow(
      { stayId: stay.id },
      deps({ now: () => minutesAfter(NOW, 1) }),
    )

    expect(again.ok).toBe(true)
    const second = once.ok ? once.value[0]?.newGrantId : undefined
    const statuses = new Map(
      (await grantsOf(stay.id)).map((g) => [g.id, g.status]),
    )
    expect(statuses.get(first.id)).toBe('revoking')
    expect(second && statuses.get(second)).toBe('cancelled')
    expect([...statuses.values()].filter((s) => s === 'planned')).toHaveLength(
      1,
    )
  })

  test('never logs a PIN', async () => {
    await insertPoint()
    const stay = await insertStay()
    await confirmCodes(keypad())

    const logs = await captureLogs(async () => {
      await newDoorCodeFlow({ stayId: stay.id }, deps())
    })

    const pins = (await grantsOf(stay.id)).map((g) => String(g.pin))
    pins.forEach((pin) => expect(logs).not.toContain(pin))
    expect(logs).toContain('door_code_renewed')
  })
})
