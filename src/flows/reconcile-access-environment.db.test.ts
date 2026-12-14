// The reconciler against a real Postgres and the fake keypad: only this environment's codes are touched, a keypad
// missing from one key-list read moves no grant, and owner actions racing a create.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { FAKE_PROVIDER_ERRORS } from '#/integrations/fakes/access-provider'
import type { AccessProvider } from '#/modules/access'
import {
  A11_ID,
  DAY_BEFORE,
  DEV_A10,
  DEV_A11,
  PREFIX,
  SETTINGS,
  TIMES,
  captureLogs,
  cipher,
  confirmCodes,
  db,
  grantsOf,
  insertPoint,
  insertStay,
  minutesAfter,
  onlyGrant,
  resetTables,
  sequenceRandom,
  setGrantStatus,
  updateStay,
} from './access-flows.test-support'
import { newDoorCode } from './new-door-code'
import { reconcileAccess } from './reconcile-access'
import {
  depsAt,
  keypads,
  createCalls,
  keypadNames,
} from './reconcile-access.test-support'

beforeEach(resetTables)
afterAll(async () => {
  await resetTables()
  await db.$client.end()
})

describe("only this environment's codes", () => {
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

describe('a keypad missing from one key-list read moves no grant', () => {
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

describe('owner actions racing the create', () => {
  const newCodeDeps = (now: Date) => ({
    db,
    cipher,
    now: () => now,
    settings: SETTINGS,
    stayTimes: TIMES,
    prefix: PREFIX,
    random: sequenceRandom('7351924'),
  })

  test('"New door code" while createKey is on its way: the old code is deleted once it lands', async () => {
    await insertPoint()
    const stay = await insertStay()
    const fake = keypads(DEV_A10)
    let raced = false
    const racing: AccessProvider = {
      ...fake,
      createCode: async (device, code) => {
        if (!raced) {
          raced = true
          const renewed = await newDoorCode(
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
          await newDoorCode({ stayId: stay.id }, newCodeDeps(DAY_BEFORE))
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
