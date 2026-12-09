// The reconciler against a real Postgres and the fake keypad: whole scenarios over several runs, with failures in
// the middle, and the stored grant rows checked after each run.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import {
  FAKE_PROVIDER_ERRORS,
  createFakeAccessProvider,
} from '#/integrations/fakes/access-provider'
import type { FakeAccessProvider } from '#/integrations/fakes/access-provider'
import type { AccessProvider } from '#/modules/access'
import {
  A11_ID,
  CHECK_IN,
  CHECK_OUT,
  DAY_BEFORE,
  DEV_A10,
  DEV_A11,
  PREFIX,
  SETTINGS,
  TIMES,
  captureLogs,
  cipher,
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
  setGrantStatus,
  updateStay,
} from './access-flows.test-support'
import {
  readStateValue,
  SWITCHBOT_CALLS_KEY,
} from '#/platform/state/integration-state'
import { reconcileAlertInput } from './access-alert-facts'
import { newDoorCodeFlow } from './new-door-code'
import { reconcileAccess } from './reconcile-access'
import type { ReconcileAccessDeps } from './reconcile-access'
import { z } from 'zod'

function depsAt(
  provider: FakeAccessProvider,
  now: Date,
  over: Partial<ReconcileAccessDeps> = {},
): ReconcileAccessDeps {
  return {
    db,
    cipher,
    provider,
    now: () => now,
    settings: SETTINGS,
    stayTimes: TIMES,
    prefix: PREFIX,
    random: sequenceRandom('4829157'),
    ...over,
  }
}

const keypads = (...devices: string[]) =>
  createFakeAccessProvider({
    keypads: Object.fromEntries(devices.map((d) => [d, []])),
  })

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

  test('a create refused by an offline hub records the error kind and stops only that keypad (L3-04)', async () => {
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
    // Both grants were recorded as sent before their call (A1). A hub that is down gives the attempt back (C1), so
    // the refused try is not counted toward the cap.
    expect(grants.map((g) => g.status)).toEqual(['creating', 'creating'])
    expect(grants.filter((g) => g.attempts === 0)).toEqual([
      expect.objectContaining({ lastError: 'hub_offline' }),
    ])
  })

  test('two offline keypads in one run are both reported (L3-04)', async () => {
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

  test('an unauthorized refusal still stops every call of the run (L3-04)', async () => {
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

  test("a delete that finds its keypad offline does not hold back another apartment's create (L3-04)", async () => {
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

  test('a later check-out while the guest is inside: the shown code is held and a new code is made for the new window', async () => {
    await insertPoint()
    const stay = await insertStay()
    const provider = keypads(DEV_A10)
    await reconcileAccess(depsAt(provider, DAY_BEFORE))
    await reconcileAccess(depsAt(provider, minutesAfter(DAY_BEFORE, 5)))
    const old = await onlyGrant(stay.id)
    const inside = new Date('2027-01-11T10:00:00Z')
    await markShown(old.id, CHECK_IN)
    const lateCheckOut = new Date('2027-01-12T12:00:00Z')
    await updateStay(stay.id, { checkOutAt: lateCheckOut })

    const result = await reconcileAccess(depsAt(provider, inside))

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
  })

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

  test('stores the SwitchBot calls as per-run deltas added up per UTC day: a restarted adapter does not overwrite them (A7)', async () => {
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

/** The fake keypad, but createCode lands the code and then reports `kind` (a timeout or 5xx after delivery). */
function landsButFails(
  fake: FakeAccessProvider,
  kind: 'network' | 'unknown' = 'network',
  times = Number.POSITIVE_INFINITY,
): AccessProvider {
  let left = times
  return {
    ...fake,
    createCode: async (device, code) => {
      const result = await fake.createCode(device, code)
      if (left <= 0) return result
      left -= 1
      return {
        ok: false,
        error:
          kind === 'network'
            ? FAKE_PROVIDER_ERRORS.network
            : { kind: 'unknown', detail: 'fake unknown' },
      }
    },
  }
}

const createCalls = (provider: FakeAccessProvider) =>
  provider.calls.filter((c) => c.method === 'createCode')

async function keypadNames(provider: FakeAccessProvider) {
  const listed = await provider.listCodes()
  if (!listed.ok) throw new Error('list failed')
  return (listed.value.get(DEV_A10) ?? []).map((c) => c.name)
}

describe('record before sending (A1)', () => {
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

    // A timeout gives the attempt back (L3-05: a vendor outage must not fail the grant), but the grant stays
    // `creating` with its send time: the code may have landed, so a retire still deletes it and a resend waits.
    expect(await onlyGrant(stay.id)).toMatchObject({
      status: 'creating',
      attempts: 0,
      lastAttemptAt: DAY_BEFORE,
      lastError: 'network',
    })
  })

  test('a timed-out create that lands after the stay is cancelled is deleted, not left on the keypad (P1)', async () => {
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

  test('a timed-out create that lands late is not sent a second time (P2)', async () => {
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

  test('a copy whose delete does not stick: capped deletes with back-off, then revoke_unverified; state dropped once gone (C3)', async () => {
    await insertPoint()
    const stay = await insertStay()
    const fake = createFakeAccessProvider({
      keypads: { [DEV_A10]: [] },
      deletesStick: true,
    })
    await confirmCodes(fake)
    const grant = await onlyGrant(stay.id)
    // A late second landing of the same createKey (A1's timeout case): same name, same PIN.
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

  test('a create that keeps failing reaches failed and the code_failed fact (A9)', async () => {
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

  test('a hub offline for an hour does not fail the grant: once it is back the code is made (C1)', async () => {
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
    'a create refused with %s does not count toward the cap either (C1, L3-05)',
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

  test('a create refused for a keypad SwitchBot does not know still counts and ends failed (C1)', async () => {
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

describe('a vendor outage does not fail a grant (L3-05)', () => {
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

describe("only this environment's codes (L3-09)", () => {
  const FOREIGN = 'aptm-p-'

  test('a create whose code name has another prefix is refused: nothing is sent, nothing is recorded as sent', async () => {
    await insertPoint()
    const stay = await insertStay()
    const provider = keypads(DEV_A10)
    // A grant made under another environment's prefix (a restored or cloned database), still waiting to be sent.
    provider.failNext('listCodes', FAKE_PROVIDER_ERRORS.hubOffline)
    await reconcileAccess(depsAt(provider, DAY_BEFORE, { prefix: FOREIGN }))
    expect((await onlyGrant(stay.id)).providerKeyName).toMatch(
      new RegExp(`^${FOREIGN}`),
    )

    let result: Awaited<ReturnType<typeof reconcileAccess>> | null = null
    const logs = await captureLogs(async () => {
      result = await reconcileAccess(
        depsAt(provider, minutesAfter(DAY_BEFORE, 10)),
      )
    })

    expect(provider.calls.filter((c) => c.method === 'createCode')).toEqual([])
    expect(await onlyGrant(stay.id)).toMatchObject({
      status: 'planned',
      attempts: 0,
    })
    expect(result).toMatchObject({
      counts: { creates: 0, conflicts: 0 },
      refusedForeignNames: 1,
      // Not a clean run: the stale-job watch and the health ping must react.
      providerError: 'unknown',
    })
    expect(logs).toContain('access_calls_refused_foreign_name')
  })

  test('refusals are logged as one line per run, not one per grant', async () => {
    await insertPoint()
    await insertPoint({
      apartmentId: A11_ID,
      name: 'A11 door',
      deviceId: DEV_A11,
    })
    await insertStay()
    await insertStay({ apartmentId: A11_ID })
    const provider = keypads(DEV_A10, DEV_A11)
    provider.failNext('listCodes', FAKE_PROVIDER_ERRORS.hubOffline)
    await reconcileAccess(depsAt(provider, DAY_BEFORE, { prefix: FOREIGN }))

    let result: Awaited<ReturnType<typeof reconcileAccess>> | null = null
    const logs = await captureLogs(async () => {
      result = await reconcileAccess(
        depsAt(provider, minutesAfter(DAY_BEFORE, 10)),
      )
    })

    expect(result).toMatchObject({
      refusedForeignNames: 2,
      providerError: 'unknown',
    })
    expect(logs.match(/access_calls_refused_foreign_name/g)).toHaveLength(1)
    expect(logs).not.toContain('access_call_refused_foreign_name')
  })

  test('an empty prefix owns no code: every call is refused', async () => {
    await insertPoint()
    const stay = await insertStay()
    const provider = keypads(DEV_A10)

    const result = await reconcileAccess(
      depsAt(provider, DAY_BEFORE, { prefix: '' }),
    )

    expect(provider.calls.filter((c) => c.method === 'createCode')).toEqual([])
    expect(result).toMatchObject({
      refusedForeignNames: 1,
      providerError: 'unknown',
    })
    expect((await onlyGrant(stay.id)).status).toBe('planned')
  })

  test('a delete for a code with another prefix is refused: the keypad keeps it', async () => {
    await insertPoint()
    const stay = await insertStay()
    const provider = keypads(DEV_A10)
    // The grant and its code belong to another environment's prefix, as after a restore of a production copy.
    await reconcileAccess(depsAt(provider, DAY_BEFORE, { prefix: FOREIGN }))
    await reconcileAccess(
      depsAt(provider, minutesAfter(DAY_BEFORE, 5), { prefix: FOREIGN }),
    )
    const foreignName = (await onlyGrant(stay.id)).providerKeyName
    expect(foreignName).toMatch(new RegExp(`^${FOREIGN}`))
    expect(await keypadNames(provider)).toEqual([foreignName])
    await updateStay(stay.id, { status: 'cancelled' })

    const logs = await captureLogs(async () => {
      await reconcileAccess(depsAt(provider, minutesAfter(DAY_BEFORE, 10)))
      await reconcileAccess(depsAt(provider, minutesAfter(DAY_BEFORE, 20)))
    })

    expect(provider.calls.filter((c) => c.method === 'deleteCode')).toEqual([])
    expect(await keypadNames(provider)).toEqual([foreignName])
    expect(logs).toContain('access_calls_refused_foreign_name')
  })

  test("this environment's own codes are sent and deleted as before", async () => {
    await insertPoint()
    const stay = await insertStay()
    const provider = keypads(DEV_A10)
    await confirmCodes(provider)
    await updateStay(stay.id, { status: 'cancelled' })

    await reconcileAccess(depsAt(provider, minutesAfter(DAY_BEFORE, 10)))

    expect(
      provider.calls.filter((c) => c.method === 'deleteCode'),
    ).toHaveLength(1)
  })
})

describe('a keypad missing from one key-list read moves no grant (L3-03)', () => {
  test('a confirmed code stays confirmed and nothing is created or deleted; a device_missing fact is raised', async () => {
    await insertPoint()
    const stay = await insertStay()
    const fake = keypads(DEV_A10)
    await confirmCodes(fake)
    const grant = await onlyGrant(stay.id)
    expect(grant.status).toBe('confirmed')
    // What the SwitchBot adapter returns for a keypad whose reply carried no key list: no entry for it.
    const badRead: AccessProvider = {
      ...fake,
      listCodes: () => Promise.resolve({ ok: true, value: new Map() }),
    }

    const result = await reconcileAccess(
      depsAt(fake, minutesAfter(DAY_BEFORE, 10), { provider: badRead }),
    )

    expect((await onlyGrant(stay.id)).status).toBe('confirmed')
    expect(result.signals).toContainEqual({
      kind: 'device_missing',
      deviceId: DEV_A10,
    })
    expect(
      fake.calls.filter(
        (c) => c.method === 'createCode' || c.method === 'deleteCode',
      ),
    ).toHaveLength(1) // the first run's create only
  })
})

describe('owner actions racing the create (A2)', () => {
  const newCodeDeps = (now: Date) => ({
    db,
    cipher,
    now: () => now,
    settings: SETTINGS,
    stayTimes: TIMES,
    prefix: PREFIX,
    random: sequenceRandom('7351924'),
  })

  test('"New door code" while createKey is on its way: the old code is deleted once it lands (P3)', async () => {
    await insertPoint()
    const stay = await insertStay()
    const fake = keypads(DEV_A10)
    let raced = false
    const racing: AccessProvider = {
      ...fake,
      createCode: async (device, code) => {
        if (!raced) {
          raced = true
          const renewed = await newDoorCodeFlow(
            { stayId: stay.id },
            newCodeDeps(DAY_BEFORE),
          )
          expect(renewed.ok).toBe(true)
        }
        return fake.createCode(device, code)
      },
    }

    await reconcileAccess(depsAt(fake, DAY_BEFORE, { provider: racing }))
    for (const minutes of [5, 10, 15, 60])
      await reconcileAccess(depsAt(fake, minutesAfter(DAY_BEFORE, minutes)))

    const grants = await grantsOf(stay.id)
    const live = grants.find((g) => g.status === 'confirmed')
    expect(grants.map((g) => g.status).sort()).toEqual(['confirmed', 'revoked'])
    expect(await keypadNames(fake)).toEqual([live?.providerKeyName])
  })

  test('"New door code" between the key list and the create: the old grant is not sent at all', async () => {
    await insertPoint()
    const stay = await insertStay()
    const fake = keypads(DEV_A10)
    let raced = false
    const racing: AccessProvider = {
      ...fake,
      listCodes: async () => {
        const listed = await fake.listCodes()
        if (!raced) {
          raced = true
          await newDoorCodeFlow({ stayId: stay.id }, newCodeDeps(DAY_BEFORE))
        }
        return listed
      },
    }

    const first = await reconcileAccess(
      depsAt(fake, DAY_BEFORE, { provider: racing }),
    )
    expect(createCalls(fake)).toHaveLength(0)
    expect(first.counts.conflicts).toBe(1)
    for (const minutes of [5, 10])
      await reconcileAccess(depsAt(fake, minutesAfter(DAY_BEFORE, minutes)))

    const grants = await grantsOf(stay.id)
    const live = grants.find((g) => g.status === 'confirmed')
    expect(grants.map((g) => g.status).sort()).toEqual([
      'cancelled',
      'confirmed',
    ])
    expect(await keypadNames(fake)).toEqual([live?.providerKeyName])
  })

  test('a grant cancelled while its createKey succeeded goes back to revoking, so the code is deleted', async () => {
    await insertPoint()
    const stay = await insertStay()
    const fake = keypads(DEV_A10)
    let raced = false
    const racing: AccessProvider = {
      ...fake,
      createCode: async (device, code) => {
        if (!raced) {
          raced = true
          await setGrantStatus((await onlyGrant(stay.id)).id, 'cancelled')
        }
        return fake.createCode(device, code)
      },
    }

    await reconcileAccess(depsAt(fake, DAY_BEFORE, { provider: racing }))

    const old = await onlyGrant(stay.id)
    expect(old).toMatchObject({
      status: 'revoking',
      lastAttemptAt: DAY_BEFORE,
      deleteAttempts: 0,
    })
    for (const minutes of [5, 10, 15])
      await reconcileAccess(
        depsAt(fake, minutesAfter(DAY_BEFORE, minutes), { provider: racing }),
      )
    const grants = await grantsOf(stay.id)
    const live = grants.find((g) => g.status === 'confirmed')
    expect(grants.find((g) => g.id === old.id)?.status).toBe('revoked')
    expect(await keypadNames(fake)).toEqual([live?.providerKeyName])
  })
})
