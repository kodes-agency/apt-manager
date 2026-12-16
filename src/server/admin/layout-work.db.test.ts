// The admin header's data against a real Postgres: urgent count, job health by the stale rule, the alert channel notice.
import { sql } from 'drizzle-orm'
import { fakeOwnerPush } from '#/integrations/fakes/owner-push'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { recordJobSuccess } from '#/flows/run-alert-checks'
import { fakeStayRef, raiseDirect } from '#/flows/alert-flows.test-support'
import { db } from '#/flows/access-flows.test-support'
import {
  putSetting,
  resetJobTables,
  testServices,
} from '#/flows/scheduled/jobs.test-support'
import { loadAdminLayout } from './layout-work'
import { insertStay } from '../../../test/support/insert-stay'

const NOW = new Date('2027-01-10T12:00:00Z')
const minutesAgo = (minutes: number): Date =>
  new Date(NOW.getTime() - minutes * 60_000)
const HOUSE_RULES = {
  version: 1,
  text: { en: 'No parties.', bg: 'Без партита.' },
  highlights: [],
}

beforeEach(async () => {
  await resetJobTables()
  await db.execute(sql`update apartment set esti_avg_night_price = 100`)
})
afterAll(async () => {
  await resetJobTables()
  await db.$client.end()
})

describe('loadAdminLayout', () => {
  test('counts only open urgent alerts', async () => {
    await raiseDirect({ kind: 'times_not_set' }, NOW)
    await raiseDirect(
      { kind: 'job_stale', job: 'daily-checks', minutesSinceSuccess: 1500 },
      NOW,
    )
    await raiseDirect({ kind: 'code_unconfirmed', stay: fakeStayRef() }, NOW)

    const view = await loadAdminLayout(testServices(NOW).services, NOW)

    expect(view.urgentAlerts).toBe(2)
  })

  test('counts the open problem reports for the navigation', async () => {
    const { id: stayId } = await insertStay(db, {
      apartmentId: null,
      beds24BookingId: 88_100_001,
      arrivalOn: '2027-01-09',
      departureOn: '2027-01-11',
    })
    for (const status of ['open', 'open', 'resolved']) {
      await db.execute(sql`
        insert into problem_report (id, stay_id, client_id, category, message, status)
        values (${crypto.randomUUID()}, ${stayId}, ${crypto.randomUUID()}, 'wifi', 'x', ${status})`)
    }

    const view = await loadAdminLayout(testServices(NOW).services, NOW)

    expect(view.openProblems).toBe(2)
  })

  test('marks a job stale only past its interval plus the grace', async () => {
    const { services } = testServices(NOW)
    // every-5-minutes: 5 + 20 grace. 24 minutes is fine, 26 is stale.
    await recordJobSuccess(db, 'every-5-minutes', minutesAgo(24))
    await recordJobSuccess(db, 'run-alert-checks', minutesAgo(26))

    const view = await loadAdminLayout(services, NOW)

    const byJob = Object.fromEntries(view.jobs.map((j) => [j.job, j]))
    expect(byJob['every-5-minutes']).toMatchObject({
      state: 'ok',
      minutesSince: 24,
    })
    expect(byJob['run-alert-checks']).toMatchObject({
      state: 'stale',
      minutesSince: 26,
    })
    expect(view.staleJobs).toBe(1)
  })

  test('a job with no success is waiting at first and stale once the watch is old enough', async () => {
    const fresh = testServices(NOW, { startedAt: minutesAgo(3) }).services
    const old = testServices(NOW, { startedAt: minutesAgo(60) }).services
    const unknown = testServices(NOW).services

    const pick = async (services: typeof fresh) =>
      (await loadAdminLayout(services, NOW)).jobs.find(
        (j) => j.job === 'every-5-minutes',
      )?.state

    expect(await pick(fresh)).toBe('waiting')
    expect(await pick(old)).toBe('stale')
    expect(await pick(unknown)).toBe('waiting')
  })

  test('phone setup follows the configured provider independently of primary channels', async () => {
    expect(
      (await loadAdminLayout(testServices(NOW).services, NOW)).hasOwnerPush,
    ).toBe(false)
    expect(
      await loadAdminLayout(
        testServices(NOW, { notifiers: {}, ownerPush: fakeOwnerPush() })
          .services,
        NOW,
      ),
    ).toMatchObject({
      hasOwnerPush: true,
      hasAlertChannel: false,
    })
  })

  test('says when no alert channel is configured', async () => {
    const both = await loadAdminLayout(testServices(NOW).services, NOW)
    const none = await loadAdminLayout(
      testServices(NOW, { notifiers: {} }).services,
      NOW,
    )
    const emailOnly = await loadAdminLayout(
      testServices(NOW, {
        notifiers: { email: testServices(NOW).email },
      }).services,
      NOW,
    )

    expect(both.hasAlertChannel).toBe(true)
    expect(none.hasAlertChannel).toBe(false)
    expect(emailOnly.hasAlertChannel).toBe(true)
  })

  test('lists the setup a production server lacks, and nothing anywhere else', async () => {
    const missing = {
      bookingSource: null,
      access: null,
      notifiers: {},
      pingHealthcheck: null,
    }
    const production = await loadAdminLayout(
      testServices(NOW, { ...missing, isProduction: true }).services,
      NOW,
    )
    const elsewhere = await loadAdminLayout(
      testServices(NOW, missing).services,
      NOW,
    )

    expect(production.missingSetup).toEqual([
      'beds24',
      'switchbot',
      'alert_channel',
      'healthcheck',
      'house_rules',
    ])
    expect(elsewhere.missingSetup).toEqual([])
  })

  test('lists missing house rules in production until they are saved, without reading a stored value', async () => {
    const production = () =>
      loadAdminLayout(testServices(NOW, { isProduction: true }).services, NOW)
    await putSetting('links.cutover_on', '2027-01-01')

    const none = await production()
    await putSetting('checkin.house_rules', HOUSE_RULES)
    const saved = await production()
    // A stored value that no longer parses still counts as saved here: the header must not fail on it.
    await putSetting('checkin.house_rules', { version: 'broken' })
    const unreadable = await production()

    expect(none.missingSetup).toEqual(['house_rules'])
    expect(saved.missingSetup).toEqual([])
    expect(unreadable.missingSetup).toEqual([])
  })

  test('names the specific apartment missing each ЕСТИ setting', async () => {
    await putSetting('links.cutover_on', '2027-01-01')
    await putSetting('checkin.house_rules', HOUSE_RULES)
    await db.execute(
      sql`update apartment set esti_avg_night_price = null where code = 'A10'`,
    )
    await db.execute(
      sql`update apartment set esti_place_uin = null where code = 'A11'`,
    )
    const view = await loadAdminLayout(
      testServices(NOW, { isProduction: true }).services,
      NOW,
    )
    expect(view.missingSetup).toEqual([
      { kind: 'esti_price', apartmentCode: 'A10' },
      { kind: 'esti_place', apartmentCode: 'A11' },
    ])
  })

  test('a complete production server lists nothing, and one channel is enough', async () => {
    await putSetting('links.cutover_on', '2027-01-01')
    await putSetting('checkin.house_rules', HOUSE_RULES)
    const complete = await loadAdminLayout(
      testServices(NOW, { isProduction: true }).services,
      NOW,
    )
    const emailOnly = await loadAdminLayout(
      testServices(NOW, {
        isProduction: true,
        notifiers: { email: testServices(NOW).email },
      }).services,
      NOW,
    )

    expect(complete.missingSetup).toEqual([])
    expect(emailOnly.missingSetup).toEqual([])
  })

  test('lists the unset cut-over date in production once Beds24 is connected, and not before or elsewhere', async () => {
    await putSetting('checkin.house_rules', HOUSE_RULES)
    const production = await loadAdminLayout(
      testServices(NOW, { isProduction: true }).services,
      NOW,
    )
    const noBeds24 = await loadAdminLayout(
      testServices(NOW, { isProduction: true, bookingSource: null }).services,
      NOW,
    )
    const elsewhere = await loadAdminLayout(testServices(NOW).services, NOW)
    await putSetting('links.cutover_on', '2027-01-01')
    const set = await loadAdminLayout(
      testServices(NOW, { isProduction: true }).services,
      NOW,
    )

    expect(production.missingSetup).toEqual(['link_cutover'])
    expect(noBeds24.missingSetup).toEqual(['beds24'])
    expect(elsewhere.missingSetup).toEqual([])
    expect(set.missingSetup).toEqual([])
  })

  test('lists deliberate pauses with their own words, in any environment, and none when nothing is paused', async () => {
    const paused = await loadAdminLayout(
      testServices(NOW, {
        doorCodesEnabled: false,
        guestMessagesEnabled: false,
      }).services,
      NOW,
    )
    const running = await loadAdminLayout(testServices(NOW).services, NOW)

    expect(paused.pausedSteps.map((p) => p.pause)).toEqual([
      'door_codes',
      'guest_messages',
    ])
    expect(paused.pausedSteps[0]?.words).toMatch(
      /paused on purpose.*DOOR_CODES/,
    )
    expect(paused.pausedSteps[1]?.words).toMatch(
      /paused on purpose.*GUEST_MESSAGES/,
    )
    expect(paused.missingSetup).toEqual([])
    expect(running.pausedSteps).toEqual([])
  })

  test("lists the owner's pauses with words that name the setting, and both sources when both pause", async () => {
    await putSetting('automation.door_codes_paused', true)
    await putSetting('automation.guest_messages_paused', true)

    const bySetting = await loadAdminLayout(testServices(NOW).services, NOW)
    const byBoth = await loadAdminLayout(
      testServices(NOW, { doorCodesEnabled: false }).services,
      NOW,
    )

    expect(bySetting.pausedSteps.map((p) => p.pause)).toEqual([
      'door_codes',
      'guest_messages',
    ])
    expect(bySetting.pausedSteps[0]?.words).toMatch(
      /paused on purpose \("Pause door codes" in Settings\).*Untick the setting to resume\./,
    )
    expect(bySetting.pausedSteps[0]?.words).not.toMatch(/DOOR_CODES/)
    expect(bySetting.jobs.map((j) => j.job)).not.toContain('reconcile-access')
    expect(byBoth.pausedSteps[0]?.words).toMatch(
      /DOOR_CODES=off in Railway and "Pause door codes" in Settings/,
    )
  })

  test('paused door codes leave the door-code job out of the job health list', async () => {
    const view = await loadAdminLayout(
      testServices(NOW, { doorCodesEnabled: false }).services,
      NOW,
    )
    expect(view.jobs.map((j) => j.job)).not.toContain('reconcile-access')
  })
})
