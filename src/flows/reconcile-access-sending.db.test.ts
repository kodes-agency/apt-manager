// The reconciler against a real Postgres and the fake keypad: a code is recorded before it is sent, so a create that
// times out or lands late is never sent twice, and a vendor outage does not fail a grant.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import {
  FAKE_PROVIDER_ERRORS,
  createFakeAccessProvider,
} from '#/integrations/fakes/access-provider'
import type { AccessProvider } from '#/modules/access'
import {
  DAY_BEFORE,
  DEV_A10,
  SETTINGS,
  confirmCodes,
  db,
  insertPoint,
  insertStay,
  minutesAfter,
  onlyGrant,
  resetTables,
  updateStay,
} from './access-flows.test-support'
import { readStateValue } from '#/platform/state/integration-state'
import { reconcileAccess } from './reconcile-access'
import { z } from 'zod'
import {
  depsAt,
  keypads,
  landsButFails,
  createCalls,
  keypadNames,
} from './reconcile-access.test-support'

beforeEach(resetTables)
afterAll(async () => {
  await resetTables()
  await db.$client.end()
})

describe('record before sending', () => {
  test('a create that times out still counts as sent: the grant is creating with the attempt and its time', async () => {
    await insertPoint()
    const stay = await insertStay()
    const fake = createFakeAccessProvider({
      keypads: { [DEV_A10]: [] },
      landAfterLists: 1,
    })

    await reconcileAccess(
      depsAt(fake, DAY_BEFORE, { provider: landsButFails(fake) }),
    )

    // A timeout gives the attempt back (a vendor outage must not fail the grant), but the grant stays
    // `creating` with its send time: the code may have landed, so a retire still deletes it and a resend waits.
    expect(await onlyGrant(stay.id)).toMatchObject({
      status: 'creating',
      attempts: 0,
      lastAttemptAt: DAY_BEFORE,
      lastError: 'network',
    })
  })

  test('a timed-out create that lands after the stay is cancelled is deleted, not left on the keypad', async () => {
    await insertPoint()
    const stay = await insertStay()
    const fake = createFakeAccessProvider({
      keypads: { [DEV_A10]: [] },
      landAfterLists: 1,
    })
    await reconcileAccess(
      depsAt(fake, DAY_BEFORE, { provider: landsButFails(fake) }),
    )
    await updateStay(stay.id, { status: 'cancelled' })

    for (const minutes of [5, 10, 60])
      await reconcileAccess(depsAt(fake, minutesAfter(DAY_BEFORE, minutes)))

    expect(await onlyGrant(stay.id)).toMatchObject({
      status: 'revoked',
      revokeReason: 'cancelled',
    })
    expect(fake.calls.filter((c) => c.method === 'deleteCode')).toHaveLength(1)
    expect(await keypadNames(fake)).toEqual([])
  })

  test('a timed-out create that lands late is not sent a second time', async () => {
    await insertPoint()
    const stay = await insertStay()
    const fake = createFakeAccessProvider({
      keypads: { [DEV_A10]: [] },
      landAfterLists: 1,
    })
    const flaky = landsButFails(fake, 'network', 1)

    for (const minutes of [0, 5, 10])
      await reconcileAccess(
        depsAt(fake, minutesAfter(DAY_BEFORE, minutes), { provider: flaky }),
      )

    expect(createCalls(fake)).toHaveLength(1)
    expect(await keypadNames(fake)).toHaveLength(1)
    expect((await onlyGrant(stay.id)).status).toBe('confirmed')
  })

  test('a second keypad code with the grant name is deleted; the grant keeps one', async () => {
    await insertPoint()
    const stay = await insertStay()
    const fake = keypads(DEV_A10)
    const twice: AccessProvider = {
      ...fake,
      createCode: async (device, code) => {
        await fake.createCode(device, code)
        return fake.createCode(device, code)
      },
    }
    await reconcileAccess(depsAt(fake, DAY_BEFORE, { provider: twice }))
    expect(await keypadNames(fake)).toHaveLength(2)

    await reconcileAccess(depsAt(fake, minutesAfter(DAY_BEFORE, 5)))

    const grant = await onlyGrant(stay.id)
    expect(grant.status).toBe('confirmed')
    expect(await keypadNames(fake)).toEqual([grant.providerKeyName])
  })

  test('a copy whose delete does not stick: capped deletes with back-off, then revoke_unverified; state dropped once gone', async () => {
    await insertPoint()
    const stay = await insertStay()
    const fake = createFakeAccessProvider({
      keypads: { [DEV_A10]: [] },
      deletesStick: true,
    })
    await confirmCodes(fake)
    const grant = await onlyGrant(stay.id)
    // A late second landing of the same createKey (a create that timed out but landed): same name, same PIN.
    await fake.createCode(DEV_A10, {
      name: grant.providerKeyName,
      pin: grant.pin ?? '000000',
      startsAt: grant.startsAt,
      endsAt: grant.endsAt,
    })
    const deletes = () =>
      fake.calls.filter((c) => c.method === 'deleteCode').length
    const kinds = new Set<string>()
    for (let m = 10; m <= 6 * 60; m += 5) {
      const r = await reconcileAccess(depsAt(fake, minutesAfter(DAY_BEFORE, m)))
      r.signals.forEach((s) => kinds.add(s.kind))
    }
    expect(deletes()).toBeLessThanOrEqual(SETTINGS.deleteAttempts)
    expect(kinds.has('revoke_unverified')).toBe(false)

    await reconcileAccess(depsAt(fake, minutesAfter(DAY_BEFORE, 8 * 60)))
    let last = await reconcileAccess(
      depsAt(fake, minutesAfter(DAY_BEFORE, 8 * 60 + 20)),
    )
    expect(deletes()).toBe(SETTINGS.deleteAttempts)
    expect(last.signals).toContainEqual({
      kind: 'revoke_unverified',
      grantId: grant.id,
      stayId: stay.id,
      overlapsAnotherStay: false,
    })
    expect((await onlyGrant(stay.id)).status).toBe('confirmed')

    // The owner deletes the copy by hand: the signal goes and the stored count is dropped.
    const listedNow = await fake.listCodes()
    if (!listedNow.ok) throw new Error('list failed')
    const copyId = listedNow.value
      .get(DEV_A10)
      ?.find((c) => c.id !== grant.providerKeyId)?.id
    const byHand: AccessProvider = {
      ...fake,
      listCodes: async () => {
        const all = await fake.listCodes()
        if (!all.ok) return all
        const kept = [...all.value].map(
          ([device, codes]) =>
            [device, codes.filter((c) => c.id !== copyId)] as const,
        )
        return { ok: true, value: new Map(kept) }
      },
    }
    last = await reconcileAccess(
      depsAt(fake, minutesAfter(DAY_BEFORE, 8 * 60 + 25), {
        provider: byHand,
      }),
    )
    expect(last.signals.map((s) => s.kind)).not.toContain('revoke_unverified')
    expect(
      await readStateValue(db, `access.dup.${grant.id}`, z.unknown()),
    ).toBeNull()
  })

  test('a create that keeps failing reaches failed and the code_failed fact', async () => {
    await insertPoint()
    const stay = await insertStay()
    const fake = keypads(DEV_A10)
    const refusing: AccessProvider = {
      ...fake,
      createCode: () =>
        Promise.resolve({
          ok: false,
          error: { kind: 'unknown', detail: 'fake unknown' },
        }),
    }

    let last = await reconcileAccess(
      depsAt(fake, DAY_BEFORE, { provider: refusing }),
    )
    for (const minutes of [10, 20, 30, 40, 50, 60])
      last = await reconcileAccess(
        depsAt(fake, minutesAfter(DAY_BEFORE, minutes), { provider: refusing }),
      )

    const grant = await onlyGrant(stay.id)
    expect(grant).toMatchObject({ status: 'failed', attempts: 5 })
    expect(last.signals).toContainEqual({
      kind: 'code_failed',
      stayId: stay.id,
      accessPointId: grant.accessPointId,
      grantId: grant.id,
    })
  })

  test('a hub offline for an hour does not fail the grant: once it is back the code is made', async () => {
    await insertPoint()
    const stay = await insertStay()
    const fake = keypads(DEV_A10)
    let hubDown = true
    // Real SwitchBot: the key list comes from the cloud and still answers; createKey says the hub is offline.
    const provider: AccessProvider = {
      ...fake,
      createCode: (device, code) =>
        hubDown
          ? Promise.resolve({
              ok: false,
              error: FAKE_PROVIDER_ERRORS.hubOffline,
            })
          : fake.createCode(device, code),
    }
    for (let m = 0; m <= 60; m += 5)
      await reconcileAccess(
        depsAt(fake, minutesAfter(DAY_BEFORE, m), { provider }),
      )

    const during = await onlyGrant(stay.id)
    expect(during).toMatchObject({
      status: 'creating',
      attempts: 0,
      lastError: 'hub_offline',
    })

    hubDown = false
    for (let m = 65; m <= 90; m += 5)
      await reconcileAccess(
        depsAt(fake, minutesAfter(DAY_BEFORE, m), { provider }),
      )

    expect(await onlyGrant(stay.id)).toMatchObject({
      status: 'confirmed',
      lastError: null,
    })
  })

  test.each([
    'unauthorized',
    'rate_limited',
    'device_offline',
    'network',
  ] as const)(
    'a create refused with %s does not count toward the cap either',
    async (kind) => {
      await insertPoint()
      const stay = await insertStay()
      const fake = keypads(DEV_A10)
      const refusing: AccessProvider = {
        ...fake,
        createCode: () =>
          Promise.resolve({ ok: false, error: { kind, detail: 'fake' } }),
      }
      for (let m = 0; m <= 120; m += 10)
        await reconcileAccess(
          depsAt(fake, minutesAfter(DAY_BEFORE, m), { provider: refusing }),
        )

      expect(await onlyGrant(stay.id)).toMatchObject({
        status: 'creating',
        attempts: 0,
        lastError: kind,
      })
    },
  )

  test('a create refused for a keypad SwitchBot does not know still counts and ends failed', async () => {
    await insertPoint()
    const stay = await insertStay()
    const fake = keypads(DEV_A10)
    const refusing: AccessProvider = {
      ...fake,
      createCode: () =>
        Promise.resolve({
          ok: false,
          error: FAKE_PROVIDER_ERRORS.deviceNotFound,
        }),
    }
    for (let m = 0; m <= 60; m += 10)
      await reconcileAccess(
        depsAt(fake, minutesAfter(DAY_BEFORE, m), { provider: refusing }),
      )

    expect(await onlyGrant(stay.id)).toMatchObject({
      status: 'failed',
      attempts: 5,
      lastError: 'device_not_found',
    })
  })
})

describe('a vendor outage does not fail a grant', () => {
  test('timeouts over many runs leave the grant creating, and once the outage ends the code is made', async () => {
    await insertPoint()
    const stay = await insertStay()
    const fake = keypads(DEV_A10)
    const timesOut: AccessProvider = {
      ...fake,
      createCode: () =>
        Promise.resolve({ ok: false, error: FAKE_PROVIDER_ERRORS.network }),
    }
    for (let m = 0; m <= 8 * 10; m += 10)
      await reconcileAccess(
        depsAt(fake, minutesAfter(DAY_BEFORE, m), { provider: timesOut }),
      )

    expect(await onlyGrant(stay.id)).toMatchObject({
      status: 'creating',
      attempts: 0,
      lastError: 'network',
    })

    // The outage ends: the next run sends the code and the one after confirms it.
    await reconcileAccess(depsAt(fake, minutesAfter(DAY_BEFORE, 100)))
    await reconcileAccess(depsAt(fake, minutesAfter(DAY_BEFORE, 105)))
    expect((await onlyGrant(stay.id)).status).toBe('confirmed')
  })
})
