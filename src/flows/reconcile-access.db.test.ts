// The reconciler against a real Postgres and the fake keypad: whole scenarios over several runs, with failures in
// the middle, and the stored grant rows checked after each run. The race and outage scenarios are in
// reconcile-access-sending.db.test.ts and reconcile-access-environment.db.test.ts.
import { markChatSent } from '#/modules/access/index.server'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import {
  FAKE_PROVIDER_ERRORS,
  createFakeAccessProvider,
} from '#/integrations/fakes/access-provider'
import {
  A11_ID,
  CHECK_IN,
  CHECK_OUT,
  DAY_BEFORE,
  DEV_A10,
  DEV_A11,
  PREFIX,
  captureLogs,
  completeCheckIn,
  confirmCodes,
  db,
  grantsOf,
  insertPoint,
  insertStay,
  markShown,
  minutesAfter,
  onlyGrant,
  resetTables,
  sequenceRandom,
  updateStay,
} from './access-flows.test-support'
import {
  readStateValue,
  SWITCHBOT_CALLS_KEY,
} from '#/platform/state/integration-state'
import { reconcileAlertInput } from './access-alert-facts'
import { reconcileAccess } from './reconcile-access'
import { z } from 'zod'
import { depsAt, keypads } from './reconcile-access.test-support'

beforeEach(resetTables)
afterAll(async () => {
  await resetTables()
  await db.$client.end()
})

describe('reconcileAccess', () => {
  test('the first run plans and sends the code; the next run confirms it', async () => {
    await insertPoint()
    const stay = await insertStay()
    const provider = keypads(DEV_A10)

    const first = await reconcileAccess(depsAt(provider, DAY_BEFORE))

    const sent = await onlyGrant(stay.id)
    expect(sent).toMatchObject({
      status: 'creating',
      attempts: 1,
      startsAt: CHECK_IN,
      endsAt: CHECK_OUT,
    })
    expect(sent.providerKeyName).toMatch(new RegExp(`^${PREFIX}[0-9a-z]+-1$`))
    expect(first.counts).toMatchObject({ planned: 1, creates: 1 })
    expect(provider.calls.map((c) => c.method)).toEqual([
      'listCodes',
      'createCode',
    ])

    await reconcileAccess(depsAt(provider, minutesAfter(DAY_BEFORE, 5)))

    const confirmed = await onlyGrant(stay.id)
    expect(confirmed.status).toBe('confirmed')
    expect(confirmed.providerKeyId).not.toBeNull()
  })

  test('nothing to do: SwitchBot is not called at all', async () => {
    await insertPoint()
    await insertStay({ arrivalOn: '2027-03-01', departureOn: '2027-03-03' })
    const provider = keypads(DEV_A10)

    const result = await reconcileAccess(depsAt(provider, DAY_BEFORE))

    expect(provider.calls).toEqual([])
    expect(result.keyListRead).toBe(false)
  })

  test('a code that lands late is confirmed without a second create', async () => {
    await insertPoint()
    const stay = await insertStay()
    const provider = createFakeAccessProvider({
      keypads: { [DEV_A10]: [] },
      landAfterLists: 1,
    })

    await reconcileAccess(depsAt(provider, DAY_BEFORE))
    await reconcileAccess(depsAt(provider, minutesAfter(DAY_BEFORE, 4)))
    expect((await onlyGrant(stay.id)).status).toBe('creating')
    await reconcileAccess(depsAt(provider, minutesAfter(DAY_BEFORE, 8)))

    const grant = await onlyGrant(stay.id)
    expect(grant.status).toBe('confirmed')
    expect(grant.attempts).toBe(1)
    expect(
      provider.calls.filter((c) => c.method === 'createCode'),
    ).toHaveLength(1)
  })

  test('a code never seen is sent again after 10 minutes', async () => {
    await insertPoint()
    const stay = await insertStay()
    const provider = keypads(DEV_A10)
    provider.dropNextCreate()

    await reconcileAccess(depsAt(provider, DAY_BEFORE))
    await reconcileAccess(depsAt(provider, minutesAfter(DAY_BEFORE, 10)))
    await reconcileAccess(depsAt(provider, minutesAfter(DAY_BEFORE, 15)))

    const grant = await onlyGrant(stay.id)
    expect(grant.status).toBe('confirmed')
    expect(grant.attempts).toBe(2)
  })

  test('hub offline: one list call, nothing sent, the grant waits; once back, the code is sent', async () => {
    await insertPoint()
    const stay = await insertStay()
    const provider = keypads(DEV_A10)
    provider.failAlways(FAKE_PROVIDER_ERRORS.hubOffline)

    const offline = await reconcileAccess(depsAt(provider, DAY_BEFORE))

    expect(offline.providerError).toBe('hub_offline')
    expect(offline.providerErrorDeviceId).toBeNull()
    expect(provider.calls.map((c) => c.method)).toEqual(['listCodes'])
    expect((await onlyGrant(stay.id)).status).toBe('planned')

    provider.succeedAgain()
    const back = await reconcileAccess(
      depsAt(provider, minutesAfter(DAY_BEFORE, 5)),
    )

    expect(back.providerError).toBeNull()
    expect((await onlyGrant(stay.id)).status).toBe('creating')
  })

  test('a create refused by an offline hub records the error kind and stops only that keypad', async () => {
    await insertPoint()
    await insertPoint({
      apartmentId: A11_ID,
      name: 'A11 door',
      deviceId: DEV_A11,
    })
    const first = await insertStay()
    const second = await insertStay({ apartmentId: A11_ID })
    const provider = keypads(DEV_A10, DEV_A11)
    provider.failNext('createCode', FAKE_PROVIDER_ERRORS.hubOffline)

    const result = await reconcileAccess(depsAt(provider, DAY_BEFORE))

    expect(result.providerError).toBe('hub_offline')
    const created = provider.calls.filter((c) => c.method === 'createCode')
    // The other keypad's create still went out: one offline hub does not hold the other apartment's code back.
    expect(created).toHaveLength(2)
    expect(result.providerErrorDeviceId).toBe(created[0]?.device)
    const grants = [
      ...(await grantsOf(first.id)),
      ...(await grantsOf(second.id)),
    ]
    // Both grants were recorded as sent before their call. A hub that is down gives the attempt back, so
    // the refused try is not counted toward the cap.
    expect(grants.map((g) => g.status)).toEqual(['creating', 'creating'])
    expect(grants.filter((g) => g.attempts === 0)).toEqual([
      expect.objectContaining({ lastError: 'hub_offline' }),
    ])
  })

  test('two offline keypads in one run are both reported', async () => {
    await insertPoint()
    await insertPoint({
      apartmentId: A11_ID,
      name: 'A11 door',
      deviceId: DEV_A11,
    })
    await insertStay()
    await insertStay({ apartmentId: A11_ID })
    const provider = keypads(DEV_A10, DEV_A11)
    provider.failNext('createCode', FAKE_PROVIDER_ERRORS.hubOffline)
    provider.failNext('createCode', FAKE_PROVIDER_ERRORS.deviceOffline)

    const result = await reconcileAccess(depsAt(provider, DAY_BEFORE))

    const created = provider.calls.filter((c) => c.method === 'createCode')
    expect(created).toHaveLength(2)
    expect(result.offlineDevices).toEqual([
      { deviceId: created[0]?.device, kind: 'hub_offline' },
      { deviceId: created[1]?.device, kind: 'device_offline' },
    ])
    expect(reconcileAlertInput(result).facts).toEqual([
      expect.objectContaining({
        kind: 'device_offline',
        deviceId: created[0]?.device,
        device: 'hub',
      }),
      expect.objectContaining({
        kind: 'device_offline',
        deviceId: created[1]?.device,
        device: 'keypad',
      }),
    ])
  })

  test('an unauthorized refusal still stops every call of the run', async () => {
    await insertPoint()
    await insertPoint({
      apartmentId: A11_ID,
      name: 'A11 door',
      deviceId: DEV_A11,
    })
    await insertStay()
    await insertStay({ apartmentId: A11_ID })
    const provider = keypads(DEV_A10, DEV_A11)
    provider.failNext('createCode', FAKE_PROVIDER_ERRORS.unauthorized)

    const result = await reconcileAccess(depsAt(provider, DAY_BEFORE))

    expect(result.providerError).toBe('unauthorized')
    expect(
      provider.calls.filter((c) => c.method === 'createCode'),
    ).toHaveLength(1)
  })

  test("a delete that finds its keypad offline does not hold back another apartment's create", async () => {
    await insertPoint()
    const first = await insertStay()
    const provider = keypads(DEV_A10, DEV_A11)
    await confirmCodes(provider)
    // The first stay is cancelled; the second apartment gets a stay (and a keypad) that is newer than the delete.
    await updateStay(first.id, { status: 'cancelled' })
    await insertPoint({
      apartmentId: A11_ID,
      name: 'A11 door',
      deviceId: DEV_A11,
    })
    const second = await insertStay({ apartmentId: A11_ID })
    provider.failNext('deleteCode', FAKE_PROVIDER_ERRORS.hubOffline)

    const result = await reconcileAccess(
      depsAt(provider, minutesAfter(DAY_BEFORE, 10)),
    )

    expect(result.providerError).toBe('hub_offline')
    expect(result.providerErrorDeviceId).toBe(DEV_A10)
    expect((await onlyGrant(second.id)).status).toBe('creating')
    expect(
      provider.calls.filter(
        (c) => c.method === 'createCode' && c.device === DEV_A11,
      ),
    ).toHaveLength(1)
  })

  test('answeredDeviceIds lists each keypad whose call came back without a stop error', async () => {
    await insertPoint()
    await insertPoint({
      apartmentId: A11_ID,
      name: 'A11 door',
      deviceId: DEV_A11,
    })
    await insertStay()
    await insertStay({ apartmentId: A11_ID })
    const provider = keypads(DEV_A10, DEV_A11)

    const result = await reconcileAccess(depsAt(provider, DAY_BEFORE))

    expect([...result.answeredDeviceIds].sort()).toEqual([DEV_A10, DEV_A11])

    await resetTables()
    await insertPoint()
    await insertStay()
    const offline = keypads(DEV_A10)
    offline.failNext('createCode', FAKE_PROVIDER_ERRORS.hubOffline)
    const stopped = await reconcileAccess(depsAt(offline, DAY_BEFORE))
    expect(stopped.answeredDeviceIds).toEqual([])
  })

  test('a cancelled stay whose code was never shown: revoked, deleted, then gone', async () => {
    await insertPoint()
    const stay = await insertStay()
    const provider = keypads(DEV_A10)
    await reconcileAccess(depsAt(provider, DAY_BEFORE))
    await reconcileAccess(depsAt(provider, minutesAfter(DAY_BEFORE, 5)))
    await updateStay(stay.id, { status: 'cancelled' })

    await reconcileAccess(depsAt(provider, minutesAfter(DAY_BEFORE, 10)))

    expect(await onlyGrant(stay.id)).toMatchObject({
      status: 'revoking',
      revokeReason: 'cancelled',
      deleteAttempts: 1,
    })
    await reconcileAccess(depsAt(provider, minutesAfter(DAY_BEFORE, 15)))
    expect((await onlyGrant(stay.id)).status).toBe('revoked')
  })

  test('a cancelled stay whose code was shown inside the protection window: held, no delete, a held_code fact', async () => {
    await insertPoint()
    const stay = await insertStay()
    const provider = keypads(DEV_A10)
    await reconcileAccess(depsAt(provider, DAY_BEFORE))
    await reconcileAccess(depsAt(provider, minutesAfter(DAY_BEFORE, 5)))
    const grant = await onlyGrant(stay.id)
    await markShown(grant.id, minutesAfter(DAY_BEFORE, 6))
    await updateStay(stay.id, { status: 'cancelled' })

    const result = await reconcileAccess(
      depsAt(provider, minutesAfter(DAY_BEFORE, 10)),
    )

    expect(await onlyGrant(stay.id)).toMatchObject({
      status: 'confirmed',
      revokeHeld: true,
      revokeReason: 'cancelled',
    })
    expect(provider.calls.some((c) => c.method === 'deleteCode')).toBe(false)
    expect(result.signals).toContainEqual({
      kind: 'held_code',
      grantId: grant.id,
      stayId: stay.id,
      overlapsAnotherStay: false,
    })
  })

  test.each(['chat', 'page'])(
    'a later check-out holds the PIN given by %s and alerts the owner about the replacement',
    async (via) => {
      await insertPoint()
      const stay = await insertStay()
      const provider = keypads(DEV_A10)
      await reconcileAccess(depsAt(provider, DAY_BEFORE))
      await reconcileAccess(depsAt(provider, minutesAfter(DAY_BEFORE, 5)))
      const old = await onlyGrant(stay.id)
      const inside = new Date('2027-01-11T10:00:00Z')
      if (via === 'chat') await markChatSent(db, old.id, CHECK_IN)
      else await markShown(old.id, CHECK_IN)
      const lateCheckOut = new Date('2027-01-12T12:00:00Z')
      await updateStay(stay.id, { checkOutAt: lateCheckOut })

      const result = await reconcileAccess(depsAt(provider, inside))

      expect(result.codeChanges).toEqual([
        { stayId: stay.id, replacedGrantId: old.id, urgent: true },
      ])
      expect(result.signals.some((s) => s.kind === 'code_unconfirmed')).toBe(
        false,
      )
      const grants = await grantsOf(stay.id)
      const kept = grants.find((g) => g.id === old.id)
      const replacement = grants.find((g) => g.id !== old.id)
      expect(kept).toMatchObject({ status: 'confirmed', revokeHeld: true })
      expect(replacement).toMatchObject({
        status: 'creating',
        replacesGrantId: old.id,
        endsAt: lateCheckOut,
      })
      expect(result.signals.some((s) => s.kind === 'held_code')).toBe(true)
    },
  )

  test('the keypad lists our code name with another PIN: not confirmed, a code_unconfirmed fact', async () => {
    await insertPoint()
    const stay = await insertStay()
    const provider = keypads(DEV_A10)
    await reconcileAccess(depsAt(provider, DAY_BEFORE))
    const grant = await onlyGrant(stay.id)
    provider.setPin(DEV_A10, grant.providerKeyName, '135792')

    const result = await reconcileAccess(
      depsAt(provider, minutesAfter(DAY_BEFORE, 5)),
    )

    expect((await onlyGrant(stay.id)).status).toBe('creating')
    expect(result.signals).toContainEqual({
      kind: 'code_unconfirmed',
      stayId: stay.id,
      accessPointId: grant.accessPointId,
    })
  })

  test('a delete that does not stick: capped deletes with back-off, then revoke_unverified', async () => {
    await insertPoint()
    const stay = await insertStay()
    const provider = createFakeAccessProvider({
      keypads: { [DEV_A10]: [] },
      deletesStick: true,
    })
    await reconcileAccess(depsAt(provider, DAY_BEFORE))
    await reconcileAccess(depsAt(provider, minutesAfter(DAY_BEFORE, 5)))
    await updateStay(stay.id, { status: 'cancelled' })
    const runAt = async (minutes: number) =>
      reconcileAccess(depsAt(provider, minutesAfter(DAY_BEFORE, minutes)))

    await runAt(10) // delete 1
    await runAt(15) // waits: next delete after 60 min
    await runAt(71) // delete 2
    await runAt(200) // waits: next delete after 360 min
    await runAt(432) // delete 3
    await runAt(440) // waits: 15 min to verify
    await runAt(448) // revoke_unverified
    const next = await runAt(453) // the diff reports it from now on

    const deletes = provider.calls.filter((c) => c.method === 'deleteCode')
    expect(deletes).toHaveLength(3)
    const grant = await onlyGrant(stay.id)
    expect(grant).toMatchObject({
      status: 'revoke_unverified',
      deleteAttempts: 3,
    })
    expect(next.signals).toContainEqual({
      kind: 'revoke_unverified',
      grantId: grant.id,
      stayId: stay.id,
      overlapsAnotherStay: false,
    })
    await runAt(460)
    expect(
      provider.calls.filter((c) => c.method === 'deleteCode'),
    ).toHaveLength(3)
  })

  test('a keypad missing from the device list: a device_missing fact, the grant is left alone', async () => {
    await insertPoint()
    const stay = await insertStay()
    const provider = keypads(DEV_A10)
    await reconcileAccess(depsAt(provider, DAY_BEFORE))
    provider.removeKeypad(DEV_A10)

    const result = await reconcileAccess(
      depsAt(provider, minutesAfter(DAY_BEFORE, 5)),
    )

    expect(result.signals).toContainEqual({
      kind: 'device_missing',
      deviceId: DEV_A10,
    })
    expect((await onlyGrant(stay.id)).status).toBe('creating')
  })

  test('a check-in completed weeks ahead makes the code at once (decision 38)', async () => {
    await insertPoint()
    const stay = await insertStay({
      arrivalOn: '2027-02-10',
      departureOn: '2027-02-12',
    })
    await completeCheckIn(stay.id, DAY_BEFORE)
    const provider = keypads(DEV_A10)

    await reconcileAccess(depsAt(provider, DAY_BEFORE))

    expect((await onlyGrant(stay.id)).status).toBe('creating')
  })

  test('stores the SwitchBot calls as per-run deltas added up per UTC day: a restarted adapter does not overwrite them', async () => {
    await insertPoint()
    await insertStay()
    const provider = keypads(DEV_A10)
    const callsSchema = z.object({ day: z.string(), calls: z.number() })
    // The adapter's in-memory count: 2 calls in the first run.
    let adapter = { day: '2027-01-09', calls: 0 }
    const counting: typeof provider = {
      ...provider,
      listCodes: async () => {
        adapter = { ...adapter, calls: adapter.calls + 1 }
        return provider.listCodes()
      },
      createCode: async (d, c) => {
        adapter = { ...adapter, calls: adapter.calls + 1 }
        return provider.createCode(d, c)
      },
    }
    const deps = (now: Date) =>
      depsAt(counting, now, {
        callCount: () => adapter,
        dailyCallLimit: 10_000,
      })

    const first = await reconcileAccess(deps(DAY_BEFORE))
    expect(first.switchbotCalls).toEqual({ day: '2027-01-09', calls: 2 })
    expect(first.switchbotCallLimit).toBe(10_000)

    // A redeploy: a new adapter starts again at 0; its run adds one list call.
    adapter = { day: '2027-01-09', calls: 0 }
    await reconcileAccess(deps(minutesAfter(DAY_BEFORE, 5)))
    expect(await readStateValue(db, SWITCHBOT_CALLS_KEY, callsSchema)).toEqual({
      day: '2027-01-09',
      calls: 3,
    })

    // A new UTC day starts the count again.
    adapter = { day: '2027-01-10', calls: 0 }
    const nextDay = await reconcileAccess(
      deps(new Date('2027-01-10T00:05:00Z')),
    )
    expect(nextDay.switchbotCalls).toEqual({ day: '2027-01-10', calls: 1 })
  })

  test('an unauthorized stop with the stored calls near the limit is logged as the quota running out', async () => {
    await insertPoint()
    await insertStay()
    const provider = keypads(DEV_A10)
    provider.failAlways(FAKE_PROVIDER_ERRORS.unauthorized)
    let calls = 0
    const counting: typeof provider = {
      ...provider,
      listCodes: async () => {
        calls += 1
        return provider.listCodes()
      },
    }

    const logs = await captureLogs(async () => {
      await reconcileAccess(
        depsAt(counting, DAY_BEFORE, {
          callCount: () => ({ day: '2027-01-09', calls }),
          dailyCallLimit: 1,
        }),
      )
    })

    expect(logs).toContain('switchbot_quota_exhausted')
  })

  test('two runs at once (no lease) never leave two live grants on one door', async () => {
    await insertPoint()
    const stay = await insertStay()
    const provider = keypads(DEV_A10)

    const results = await Promise.all([
      reconcileAccess(depsAt(provider, DAY_BEFORE)),
      reconcileAccess(
        depsAt(provider, DAY_BEFORE, { random: sequenceRandom('2648173') }),
      ),
    ])

    expect(results).toHaveLength(2)
    expect(await grantsOf(stay.id)).toHaveLength(1)
  })

  test('never writes a PIN to the logs, across creates, failures and conflicts', async () => {
    await insertPoint()
    const stay = await insertStay()
    const provider = keypads(DEV_A10)

    const logs = await captureLogs(async () => {
      provider.failNext('createCode', FAKE_PROVIDER_ERRORS.network)
      await reconcileAccess(depsAt(provider, DAY_BEFORE))
      await reconcileAccess(depsAt(provider, minutesAfter(DAY_BEFORE, 10)))
      await reconcileAccess(depsAt(provider, minutesAfter(DAY_BEFORE, 15)))
    })

    const grant = await onlyGrant(stay.id)
    expect(grant.status).toBe('confirmed')
    expect(grant.pin).toMatch(/^\d{6}$/)
    expect(logs).toContain('access_reconciled')
    expect(logs).not.toContain(String(grant.pin))
  })
})
