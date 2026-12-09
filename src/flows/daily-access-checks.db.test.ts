// The daily keypad checks against a real Postgres and the fake keypad: cleanup once per Sofia day, keypad nearly
// full, battery for upcoming arrivals, and a failed key list that leaves the day open.
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import type { ProviderCode } from '#/modules/access'
import {
  FAKE_PROVIDER_ERRORS,
  createFakeAccessProvider,
} from '#/integrations/fakes/access-provider'
import type { FakeAccessProvider } from '#/integrations/fakes/access-provider'
import {
  A11_ID,
  DAY_BEFORE,
  DEV_A10,
  DEV_A11,
  PREFIX,
  SETTINGS,
  TIMES,
  cipher,
  db,
  insertPoint,
  insertStay,
  minutesAfter,
  onlyGrant,
  resetTables,
  sequenceRandom,
} from './access-flows.test-support'
import { runDailyAccessChecks } from './daily-access-checks'
import type { DailyAccessChecksDeps } from './daily-access-checks'
import {
  readStateValue,
  SWITCHBOT_CALLS_KEY,
} from '#/platform/state/integration-state'
import { reconcileAccess } from './reconcile-access'
import { z } from 'zod'

/** 01:30 UTC on 2027-01-09 (03:30 Sofia). */
const NIGHT = new Date('2027-01-09T01:30:00Z')

const code = (id: string, name: string): ProviderCode => ({
  id,
  name,
  status: 'normal',
  pin: null,
})

function depsAt(
  provider: FakeAccessProvider,
  now: Date,
  over: Partial<DailyAccessChecksDeps> = {},
): DailyAccessChecksDeps {
  return {
    db,
    cipher,
    provider,
    now: () => now,
    prefix: PREFIX,
    cleanupEnabled: true,
    batteryLowPercent: 20,
    ...over,
  }
}

const methods = (provider: FakeAccessProvider) =>
  provider.calls.map((c) => c.method)

beforeEach(resetTables)
afterAll(async () => {
  await resetTables()
  await db.$client.end()
})

describe('runDailyAccessChecks', () => {
  test('deletes our orphan and expired codes once, never the owner codes or a code a grant still uses', async () => {
    await insertPoint()
    const stay = await insertStay()
    const provider = createFakeAccessProvider({
      keypads: {
        [DEV_A10]: [
          code('901', `${PREFIX}zz-1`),
          code('902', 'cleaner'),
          code('903', 'spike-test'),
        ],
      },
    })
    await reconcileAccess({
      db,
      cipher,
      provider,
      now: () => DAY_BEFORE,
      settings: SETTINGS,
      stayTimes: TIMES,
      prefix: PREFIX,
      random: sequenceRandom('4829157'),
    })
    const live = await onlyGrant(stay.id)

    const result = await runDailyAccessChecks(
      depsAt(provider, minutesAfter(DAY_BEFORE, 10)),
    )

    const deletes = provider.calls.flatMap((c) =>
      c.method === 'deleteCode' ? [c.providerCodeId] : [],
    )
    expect(deletes).toEqual(['901'])
    expect(result.cleanup).toEqual({ deletes: 1, failures: 0 })
    expect(result.keypadChecked).toBe(true)
    expect(live.status).toBe('creating')
  })

  test('runs at most once per Sofia day; the next day it runs again', async () => {
    const provider = createFakeAccessProvider({
      keypads: { [DEV_A10]: [code('901', `${PREFIX}zz-1`)] },
      deletesStick: true,
    })

    await runDailyAccessChecks(depsAt(provider, NIGHT))
    const again = await runDailyAccessChecks(
      depsAt(provider, new Date('2027-01-09T20:00:00Z')),
    )

    expect(methods(provider)).toEqual(['listCodes', 'deleteCode'])
    expect(again.keypadChecked).toBe(false)

    // 2027-01-09T22:30Z is already 2027-01-10 in Sofia.
    await runDailyAccessChecks(
      depsAt(provider, new Date('2027-01-09T22:30:00Z')),
    )
    expect(methods(provider)).toEqual([
      'listCodes',
      'deleteCode',
      'listCodes',
      'deleteCode',
    ])
  })

  test('outside production: no deletes, but the keypad check runs and the day is marked', async () => {
    const provider = createFakeAccessProvider({
      keypads: { [DEV_A10]: [code('901', `${PREFIX}zz-1`)] },
    })

    const result = await runDailyAccessChecks(
      depsAt(provider, NIGHT, { cleanupEnabled: false }),
    )
    await runDailyAccessChecks(depsAt(provider, minutesAfter(NIGHT, 30)))

    expect(methods(provider)).toEqual(['listCodes'])
    expect(result.keypadChecked).toBe(true)
  })

  test('a keypad at 80% of its code limit is reported', async () => {
    const full = Array.from({ length: 80 }, (_, i) =>
      code(String(i + 1), `owner-${i}`),
    )
    const provider = createFakeAccessProvider({
      keypads: { [DEV_A10]: full, [DEV_A11]: [] },
    })

    const result = await runDailyAccessChecks(depsAt(provider, NIGHT))

    expect(result.signals).toEqual([
      {
        kind: 'keypad_nearly_full',
        deviceId: DEV_A10,
        codeCount: 80,
        codeLimit: 100,
      },
    ])
  })

  test('a failed key list leaves the day open, so a later run the same day tries again', async () => {
    const provider = createFakeAccessProvider({ keypads: { [DEV_A10]: [] } })
    provider.failNext('listCodes', FAKE_PROVIDER_ERRORS.hubOffline)

    const failed = await runDailyAccessChecks(depsAt(provider, NIGHT))
    const retried = await runDailyAccessChecks(
      depsAt(provider, minutesAfter(NIGHT, 60)),
    )

    expect(failed).toMatchObject({
      providerError: 'hub_offline',
      keypadChecked: false,
    })
    expect(retried.keypadChecked).toBe(true)
  })

  test('reads the battery only for keypads with an arrival in the next 3 days and reports a low one', async () => {
    await insertPoint()
    await insertPoint({
      apartmentId: A11_ID,
      name: 'A11 door',
      deviceId: DEV_A11,
    })
    await insertStay({ arrivalOn: '2027-01-11', departureOn: '2027-01-13' })
    await insertStay({
      apartmentId: A11_ID,
      arrivalOn: '2027-01-20',
      departureOn: '2027-01-22',
    })
    const provider = createFakeAccessProvider({
      keypads: { [DEV_A10]: [], [DEV_A11]: [] },
      batteries: { [DEV_A10]: 15, [DEV_A11]: 90 },
    })

    const result = await runDailyAccessChecks(depsAt(provider, NIGHT))

    expect(result.batteries).toEqual([{ deviceId: DEV_A10, level: 15 }])
    expect(result.lowBatteries).toEqual([{ deviceId: DEV_A10, level: 15 }])
    expect(
      provider.calls.filter((c) => c.method === 'getBattery'),
    ).toHaveLength(1)
  })

  test('adds its SwitchBot calls to the stored count of the day (A7)', async () => {
    await insertPoint()
    const provider = createFakeAccessProvider({ keypads: { [DEV_A10]: [] } })
    await db.execute(
      sql`insert into integration_state (key, value) values (${SWITCHBOT_CALLS_KEY}, ${JSON.stringify({ day: '2027-01-09', calls: 40 })}::jsonb)`,
    )

    await runDailyAccessChecks(
      depsAt(provider, NIGHT, {
        callCount: () => ({ day: '2027-01-09', calls: provider.calls.length }),
      }),
    )

    expect(
      await readStateValue(
        db,
        SWITCHBOT_CALLS_KEY,
        z.object({ day: z.string(), calls: z.number() }),
      ),
    ).toEqual({ day: '2027-01-09', calls: 40 + provider.calls.length })
    expect(provider.calls.length).toBeGreaterThan(0)
  })
})
