// The daily job (01:30 UTC) against a real Postgres with the fake keypad: battery and keypad checks into alerts, the
// purge-expired (which also deletes alerts resolved more than 90 days ago), and `last_success` only after a clean run.
import { fakeGuidePhotos } from '#/integrations/fakes/guide-photos'
import { photoKey } from '#/modules/media'
import { registerGuidePhoto } from '#/modules/media/index.server'
import { newId } from '#/shared/ids'
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { z } from 'zod'
import {
  FAKE_PROVIDER_ERRORS,
  createFakeAccessProvider,
} from '#/integrations/fakes/access-provider'
import {
  captureLogs,
  db,
  insertPoint,
  insertStay,
} from '../access-flows.test-support'
import { alertRows, openRows, raiseDirect } from '../alert-flows.test-support'
import type { AccessRun } from '../services'
import {
  readStateValue,
  SWITCHBOT_CALLS_KEY,
} from '#/platform/state/integration-state'
import { dailyJob, runDailyJob } from './daily-job'
import { every5Minutes } from './every-5-minutes'
import {
  KEYPAD_A10,
  lastSuccess,
  putSetting,
  putStayTimes,
  resetJobTables,
  testServices,
} from './jobs.test-support'

/** 01:30 UTC, two days before the default stay's arrival (2027-01-10). */
const NOW = new Date('2027-01-08T01:30:00Z')
const DAY_MS = 24 * 60 * 60 * 1000
/** `access.battery_low_percent` when not set. */
const DEFAULT_BATTERY_LOW_PERCENT = 20

beforeEach(async () => {
  await resetJobTables()
  await putStayTimes()
})
afterAll(async () => {
  await resetJobTables()
  await db.$client.end()
})

async function resolvedAlertDaysAgo(days: number): Promise<string> {
  const alert = await raiseDirect(
    { kind: 'job_stale', job: 'pull-bookings', minutesSinceSuccess: 60 + days },
    NOW,
  )
  const at = new Date(NOW.getTime() - days * DAY_MS).toISOString()
  await db.execute(
    sql`update alert set resolved_at = ${at} where id = ${alert.id}`,
  )
  return alert.id
}

describe('the daily job', () => {
  test('a bucket failure fails only the photo step and the daily job, keeping the purge heartbeat current', async () => {
    const photo = { bytes: Uint8Array.of(7, 8), height: 2, width: 1 }
    const guidePhotos = fakeGuidePhotos(photo)
    const { services } = testServices(
      NOW,
      {},
      createFakeAccessProvider({ keypads: { [KEYPAD_A10]: [] } }),
    )
    const id = crypto.randomUUID()
    const key = photoKey(newId(), id)
    if (!key) throw Error('Invalid key')
    await registerGuidePhoto(
      db,
      id,
      key,
      photo,
      new Date(NOW.getTime() - 2 * DAY_MS),
    )
    await guidePhotos.put(key, photo.bytes)
    guidePhotos.down = true
    const failed = await dailyJob({ ...services, guidePhotos })
    expect(failed.steps).toEqual({
      dailyAccessChecks: 'ok',
      purgeExpired: 'ok',
      guidePhotoCleanup: 'failed',
    })
    expect(await lastSuccess('purge-expired')).toBe(NOW.toISOString())
    expect(await lastSuccess('daily-checks')).toBeNull()
    guidePhotos.down = false
    const retry = await dailyJob({ ...services, guidePhotos })
    expect(retry.steps.guidePhotoCleanup).toBe('ok')
    expect(await lastSuccess('daily-checks')).toBe(NOW.toISOString())
    expect(guidePhotos.objects.size).toBe(0)
  })
  test('a low keypad battery before an arrival raises battery_low; old resolved alerts are purged', async () => {
    await insertPoint({ deviceId: KEYPAD_A10 })
    await insertStay()
    const provider = createFakeAccessProvider({
      keypads: { [KEYPAD_A10]: [] },
      batteries: { [KEYPAD_A10]: DEFAULT_BATTERY_LOW_PERCENT },
    })
    await resolvedAlertDaysAgo(91)
    const recent = await resolvedAlertDaysAgo(10)
    const t = testServices(NOW, {}, provider)

    const outcome = await runDailyJob(t.services)

    expect(outcome.status).toBe('done')
    expect((await openRows()).map((r) => [r.kind, r.severity])).toEqual([
      ['battery_low', 'normal'],
    ])
    expect(
      (await alertRows()).filter((r) => r.resolved).map((r) => r.id),
    ).toEqual([recent])
    expect(provider.calls.map((c) => c.method)).toEqual([
      'listCodes',
      'getBattery',
    ])
    expect(await lastSuccess('daily-checks')).toBe(NOW.toISOString())
    expect(await lastSuccess('purge-expired')).toBe(NOW.toISOString())
  })

  test.each([
    ['not set (20%)', null, 30, []],
    ['set to 35%', 35, 30, [['battery_low', 'normal']]],
    ['set to 35%, battery 36%', 35, 36, []],
    ['set to 5%, battery 20%', 5, 20, []],
  ] as const)(
    'the battery threshold comes from access.battery_low_percent: %s',
    async (_, threshold, level, expected) => {
      if (threshold !== null)
        await putSetting('access.battery_low_percent', threshold)
      await insertPoint({ deviceId: KEYPAD_A10 })
      await insertStay()
      const provider = createFakeAccessProvider({
        keypads: { [KEYPAD_A10]: [] },
        batteries: { [KEYPAD_A10]: level },
      })

      await dailyJob(testServices(NOW, {}, provider).services)

      expect((await openRows()).map((r) => [r.kind, r.severity])).toEqual(
        expected,
      )
    },
  )

  test('outside production no code is deleted (the cleanup flag comes from the services)', async () => {
    const provider = createFakeAccessProvider({
      keypads: {
        [KEYPAD_A10]: [
          { id: '901', name: 'aptm-t-zz-1', status: 'expired', pin: null },
        ],
      },
    })
    const t = testServices(NOW, {}, provider)
    await dailyJob(t.services)
    expect(provider.calls.map((c) => c.method)).not.toContain('deleteCode')
  })

  test('SwitchBot unauthorized: the purge still runs and the token alert opens, but no daily-checks success', async () => {
    const provider = createFakeAccessProvider({ keypads: { [KEYPAD_A10]: [] } })
    provider.failAlways(FAKE_PROVIDER_ERRORS.unauthorized)
    await resolvedAlertDaysAgo(91)
    const t = testServices(NOW, {}, provider)

    const result = await dailyJob(t.services)

    expect(result.steps).toEqual({
      dailyAccessChecks: 'failed',
      purgeExpired: 'ok',
      guidePhotoCleanup: 'skipped',
    })
    // The resolved alert is purged; only the "renew the token" alert is there.
    expect((await alertRows()).map((r) => r.dedupeKey)).toEqual([
      'sync_failing:switchbot:credentials',
    ])
    expect(await lastSuccess('daily-checks')).toBeNull()
    expect(await lastSuccess('purge-expired')).toBe(NOW.toISOString())
  })

  test('a second run the same day makes no SwitchBot call and leaves the "token refused" alert open', async () => {
    const t = testServices(NOW)
    await dailyJob(t.services)
    const callsAfterFirst = t.provider.calls.length
    await raiseDirect(
      { kind: 'sync_failing', source: 'switchbot', reason: 'unauthorized' },
      NOW,
    )

    // The keypad check already ran this Sofia day and no arrival needs a battery reading: nothing is called.
    await dailyJob(t.services)

    expect(t.provider.calls).toHaveLength(callsAfterFirst)
    expect((await openRows()).map((r) => r.dedupeKey)).toContain(
      'sync_failing:switchbot:credentials',
    )
  })

  test('without SwitchBot the access checks are skipped and logged; the run still counts', async () => {
    const t = testServices(NOW, { access: null })
    let result: Awaited<ReturnType<typeof dailyJob>> | undefined
    const logs = await captureLogs(async () => {
      result = await dailyJob(t.services)
    })
    expect(result?.steps.dailyAccessChecks).toBe('skipped')
    expect(logs).toMatch(
      /integration_not_configured.*"integration":"switchbot"/,
    )
    expect(await lastSuccess('daily-checks')).toBe(NOW.toISOString())
  })

  test('in production a missing SwitchBot fails the access checks and the daily run does not count', async () => {
    const t = testServices(NOW, { access: null, isProduction: true })
    let result: Awaited<ReturnType<typeof dailyJob>> | undefined
    const logs = await captureLogs(async () => {
      result = await dailyJob(t.services)
    })
    expect(result?.steps.dailyAccessChecks).toBe('failed')
    expect(logs).toMatch(
      /required_integration_missing.*"integration":"switchbot"/,
    )
    expect(await lastSuccess('daily-checks')).toBeNull()
  })

  test('paused door codes: the keypad checks make no call and report paused; the run still counts', async () => {
    const t = testServices(NOW, { doorCodesEnabled: false, isProduction: true })

    const result = await dailyJob(t.services)

    expect(result.steps).toEqual({
      dailyAccessChecks: 'paused',
      purgeExpired: 'ok',
      guidePhotoCleanup: 'skipped',
    })
    expect(t.provider.calls).toEqual([])
    expect(await lastSuccess('daily-checks')).toBe(NOW.toISOString())
  })

  test("the owner's pause setting stops the keypad checks as the environment switch does, and unticking it resumes them", async () => {
    await putSetting('automation.door_codes_paused', true)
    const t = testServices(NOW, { isProduction: true })

    const pausedRun = await dailyJob(t.services)

    expect(pausedRun.steps).toEqual({
      dailyAccessChecks: 'paused',
      purgeExpired: 'ok',
      guidePhotoCleanup: 'skipped',
    })
    expect(t.provider.calls).toEqual([])
    expect(await lastSuccess('daily-checks')).toBe(NOW.toISOString())

    await putSetting('automation.door_codes_paused', false)
    const resumed = await dailyJob(t.services)

    expect(resumed.steps.dailyAccessChecks).toBe('ok')
  })

  test('the daily job and the 5-minute job at once: each stores only its own SwitchBot calls', async () => {
    await insertPoint({ deviceId: KEYPAD_A10 })
    await insertStay()
    const fake = createFakeAccessProvider({
      keypads: { [KEYPAD_A10]: [] },
      batteries: { [KEYPAD_A10]: 80 },
    })
    // 01:30 UTC inside the lead window: the 5-minute job lists and creates while the daily job checks the keypad.
    const at = new Date('2027-01-09T01:30:00Z')
    let real = 0
    const tick = () => new Promise((resolve) => setTimeout(resolve, 10))
    // What container.ts does: a new adapter per run, each counting its own calls.
    const openRun = (): AccessRun => {
      let calls = 0
      async function counted<T>(call: () => Promise<T>): Promise<T> {
        calls += 1
        real += 1
        await tick()
        return call()
      }
      return {
        provider: {
          listCodes: () => counted(() => fake.listCodes()),
          createCode: (d, c) => counted(() => fake.createCode(d, c)),
          deleteCode: (d, id) => counted(() => fake.deleteCode(d, id)),
          getBattery: (d) => counted(() => fake.getBattery(d)),
        },
        callCount: () => ({ day: '2027-01-09', calls }),
      }
    }
    const t = testServices(at, {}, fake)
    if (t.services.access === null) throw new Error('no access services')
    const services = {
      ...t.services,
      access: { ...t.services.access, openRun },
    }

    await Promise.all([every5Minutes(services), dailyJob(services)])

    const stored = await readStateValue(
      db,
      SWITCHBOT_CALLS_KEY,
      z.object({ day: z.string(), calls: z.number() }),
    )
    expect(real).toBeGreaterThanOrEqual(3)
    expect(stored).toEqual({ day: '2027-01-09', calls: real })
  })
})
