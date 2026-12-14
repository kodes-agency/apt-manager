// The 5-minute job against a real Postgres with fake adapters and a fixed clock: the steps in order, each isolated,
// the alerts delivered, `last_success` per job and the healthcheck ping only after a clean run.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import {
  FAKE_PROVIDER_ERRORS,
  createFakeAccessProvider,
} from '#/integrations/fakes/access-provider'
import { createFakeGuestMessenger } from '#/integrations/fakes/guest-messenger'
import {
  DAY_BEFORE,
  captureLogs,
  completeCheckIn,
  db,
  insertPoint,
  insertStay,
  minutesAfter,
  updateStay,
} from '../access-flows.test-support'
import {
  fakeStayRef,
  insertLink,
  openRows,
  raiseDirect,
} from '../alert-flows.test-support'
import { every5Minutes, runEvery5Minutes } from './every-5-minutes'
import {
  KEYPAD_A10,
  PING_URL,
  clearStayTimes,
  lastSuccess,
  putSetting,
  putStayTimes,
  recordingFetch,
  resetJobTables,
  testServices,
} from './jobs.test-support'
import { pingHealthcheck } from '#/integrations/healthcheck'

const NOW = DAY_BEFORE
const NOW_ISO = NOW.toISOString()

beforeEach(async () => {
  await resetJobTables()
  await putStayTimes()
})
afterAll(async () => {
  await resetJobTables()
  await db.$client.end()
})

/** A booked stay in A10 inside the lead time (its code is due), with the A10 keypad. */
async function bookedStayWithKeypad(): Promise<string> {
  await insertPoint({ deviceId: KEYPAD_A10 })
  const { id } = await insertStay()
  // A written link, so the arrival is not also a "guest link missing" alert.
  await insertLink(id, { writtenAt: NOW })
  return id
}

describe('the 5-minute job', () => {
  test('a clean run: code created, alert raised and delivered, last_success written, monitor pinged', async () => {
    await bookedStayWithKeypad()
    // Booking.com virtual room: urgent "unassigned".
    await insertLink((await insertStay({ apartmentId: null })).id, {
      writtenAt: NOW,
    })
    const t = testServices(NOW)

    const outcome = await runEvery5Minutes(t.services)

    expect(outcome.status).toBe('done')
    expect(t.provider.calls.map((c) => c.method)).toEqual([
      'listCodes',
      'createCode',
    ])
    expect(t.provider.calls[1]).toMatchObject({ device: KEYPAD_A10 })
    const open = await openRows()
    expect(open.map((r) => [r.kind, r.severity])).toEqual([
      ['stay_unassigned', 'urgent'],
    ])
    expect(t.telegram.sent).toHaveLength(1)
    expect(t.email.sent).toHaveLength(1)
    for (const job of [
      'reconcile-access',
      'write-back-links',
      'run-alert-checks',
      'every-5-minutes',
    ] as const) {
      expect(await lastSuccess(job)).toBe(NOW_ISO)
    }
    expect(t.ping.urls()).toEqual([PING_URL])
  })

  test('a step that throws is logged, the later steps still run, and there is no ping', async () => {
    await bookedStayWithKeypad()
    await raiseDirect({ kind: 'sync_failing', source: 'pull' }, NOW)
    const broken = createFakeAccessProvider({ keypads: { [KEYPAD_A10]: [] } })
    const t = testServices(
      NOW,
      {},
      {
        ...broken,
        listCodes: () => Promise.reject(new Error('keypad adapter bug')),
      },
    )

    let result: Awaited<ReturnType<typeof every5Minutes>> | undefined
    const logs = await captureLogs(async () => {
      result = await every5Minutes(t.services)
    })

    expect(result?.steps).toMatchObject({
      reconcileAccess: 'failed',
      writeBackLinks: 'ok',
      runAlertChecks: 'ok',
      deliverAlerts: 'ok',
    })
    expect(logs).toContain('job_step_failed')
    expect(t.email.sent).toHaveLength(1)
    expect(await lastSuccess('reconcile-access')).toBeNull()
    expect(await lastSuccess('run-alert-checks')).toBe(NOW_ISO)
    expect(await lastSuccess('every-5-minutes')).toBeNull()
    expect(t.ping.urls()).toEqual([])
  })

  test('SwitchBot unauthorized: no reconcile-access success, so a lasting failure ends in job_stale', async () => {
    await bookedStayWithKeypad()
    const provider = createFakeAccessProvider({
      keypads: { [KEYPAD_A10]: [] },
    })
    provider.failAlways(FAKE_PROVIDER_ERRORS.unauthorized)
    const t = testServices(NOW, {}, provider)

    const result = await every5Minutes(t.services)

    expect(result.steps.reconcileAccess).toBe('failed')
    expect(await lastSuccess('reconcile-access')).toBeNull()
    expect(await lastSuccess('write-back-links')).toBe(NOW_ISO)
    expect(await lastSuccess('every-5-minutes')).toBeNull()
    expect(t.ping.urls()).toEqual([])
  })

  test('SwitchBot unauthorized raises an urgent "renew the token" alert; an unreachable SwitchBot keeps it; an answer resolves it', async () => {
    await bookedStayWithKeypad()
    const provider = createFakeAccessProvider({
      keypads: { [KEYPAD_A10]: [] },
    })
    const t = testServices(NOW, {}, provider)
    const switchbotAlert = async () =>
      (await openRows()).find(
        (r) => r.dedupeKey === 'sync_failing:switchbot:credentials',
      )

    provider.failAlways(FAKE_PROVIDER_ERRORS.unauthorized)
    await every5Minutes(t.services)
    expect(await switchbotAlert()).toMatchObject({
      severity: 'urgent',
      title: 'SwitchBot token refused',
    })
    expect((await switchbotAlert())?.body).toMatch(/Renew the token/)

    provider.failAlways(FAKE_PROVIDER_ERRORS.network)
    await every5Minutes(t.services)
    expect(await switchbotAlert()).toBeDefined()

    provider.succeedAgain()
    await every5Minutes(t.services)
    expect(await switchbotAlert()).toBeUndefined()
  })

  test('a run that makes no SwitchBot call leaves the "token refused" alert open (it heard nothing)', async () => {
    // No stay needs a code, so the reconciler has no keypad work and calls nothing.
    await raiseDirect(
      { kind: 'sync_failing', source: 'switchbot', reason: 'unauthorized' },
      NOW,
    )
    const t = testServices(NOW)

    await every5Minutes(t.services)

    expect(t.provider.calls).toEqual([])
    expect((await openRows()).map((r) => r.dedupeKey)).toContain(
      'sync_failing:switchbot:credentials',
    )
  })

  test('a job that never succeeded since the process started is judged from the start time (job_stale)', async () => {
    await bookedStayWithKeypad()
    const provider = createFakeAccessProvider({
      keypads: { [KEYPAD_A10]: [] },
    })
    provider.failAlways(FAKE_PROVIDER_ERRORS.unauthorized)
    const startedAt = new Date(NOW.getTime() - 60 * 60_000)
    const t = testServices(NOW, { startedAt }, provider)

    await every5Minutes(t.services)

    expect(
      (await openRows())
        .filter((r) => r.kind === 'job_stale')
        .map((r) => r.dedupeKey),
    ).toContain('job_stale:reconcile-access')
  })

  test('a hub offline still counts as a reconcile success (it has its own alert)', async () => {
    await bookedStayWithKeypad()
    const provider = createFakeAccessProvider({
      keypads: { [KEYPAD_A10]: [] },
    })
    provider.failNext('createCode', FAKE_PROVIDER_ERRORS.hubOffline)
    const t = testServices(NOW, {}, provider)

    const result = await every5Minutes(t.services)

    expect(result.steps.reconcileAccess).toBe('ok')
    expect(await lastSuccess('reconcile-access')).toBe(NOW_ISO)
    expect((await openRows()).map((r) => r.kind)).toContain('device_offline')
  })

  test('the chat step gives up on a code: code_chat_failed opens, and resolves once the stay no longer wants it', async () => {
    const stayId = await bookedStayWithKeypad()
    await completeCheckIn(stayId, NOW)
    const provider = createFakeAccessProvider({
      keypads: { [KEYPAD_A10]: [] },
    })
    const messenger = createFakeGuestMessenger()
    messenger.failAlways({ kind: 'rejected', detail: 'fake refusal' })
    const runAt = (minutes: number) =>
      every5Minutes(
        testServices(
          minutesAfter(NOW, minutes),
          { guestMessenger: messenger },
          provider,
        ).services,
      )

    for (const minutes of [0, 5, 10, 15]) await runAt(minutes)

    expect(messenger.attempts).toBe(3)
    const open = await openRows()
    expect(
      open.filter((r) => r.kind === 'code_chat_failed').map((r) => r.severity),
    ).toEqual(['normal'])

    await updateStay(stayId, { status: 'cancelled' })
    await runAt(20)

    expect((await openRows()).map((r) => r.kind)).not.toContain(
      'code_chat_failed',
    )
  })

  test('integrations that are not configured are skipped and logged, and the run still counts', async () => {
    await bookedStayWithKeypad()
    const t = testServices(NOW, {
      access: null,
      bookingSource: null,
      guestMessenger: null,
      notifiers: {},
    })

    let result: Awaited<ReturnType<typeof every5Minutes>> | undefined
    const logs = await captureLogs(async () => {
      result = await every5Minutes(t.services)
    })

    expect(result?.steps).toEqual({
      reconcileAccess: 'skipped',
      sendCodeMessages: 'skipped',
      writeBackLinks: 'skipped',
      runAlertChecks: 'ok',
      deliverAlerts: 'ok',
    })
    for (const integration of ['switchbot', 'beds24']) {
      expect(logs).toMatch(
        new RegExp(
          `integration_not_configured.*"integration":"${integration}"`,
        ),
      )
    }
    expect(await lastSuccess('reconcile-access')).toBeNull()
    expect(await lastSuccess('every-5-minutes')).toBe(NOW_ISO)
    expect(t.ping.urls()).toEqual([PING_URL])
  })

  test('in production a missing Beds24 or SwitchBot fails its steps, the job is unclean and the monitor is not pinged', async () => {
    await bookedStayWithKeypad()
    const t = testServices(NOW, {
      isProduction: true,
      access: null,
      bookingSource: null,
      guestMessenger: null,
    })

    let result: Awaited<ReturnType<typeof every5Minutes>> | undefined
    const logs = await captureLogs(async () => {
      result = await every5Minutes(t.services)
    })

    expect(result?.steps).toMatchObject({
      reconcileAccess: 'failed',
      sendCodeMessages: 'failed',
      writeBackLinks: 'failed',
      runAlertChecks: 'ok',
      deliverAlerts: 'ok',
    })
    expect(result?.pinged).toBe(false)
    expect(t.ping.urls()).toEqual([])
    expect(await lastSuccess('every-5-minutes')).toBeNull()
    for (const integration of ['switchbot', 'beds24']) {
      expect(logs).toMatch(
        new RegExp(
          `required_integration_missing.*"integration":"${integration}"`,
        ),
      )
    }
  })

  test('in production a missing monitor or alert channel makes the run unclean and says so', async () => {
    const t = testServices(NOW, {
      isProduction: true,
      notifiers: {},
      pingHealthcheck: null,
    })

    let result: Awaited<ReturnType<typeof every5Minutes>> | undefined
    const logs = await captureLogs(async () => {
      result = await every5Minutes(t.services)
    })

    expect(result?.steps.deliverAlerts).toBe('failed')
    expect(result?.clean).toBe(false)
    expect(await lastSuccess('every-5-minutes')).toBeNull()
    expect(logs).toMatch(
      /required_integration_missing.*"integration":"alert_channel"/,
    )
  })

  test('alerts due and every alert channel down: the delivery step fails, the run is unclean and the monitor is not pinged', async () => {
    await raiseDirect({ kind: 'sync_failing', source: 'pull' }, NOW)
    const t = testServices(NOW)
    t.telegram.failAlways({ kind: 'unauthorized', detail: 'revoked' })
    t.email.failAlways({ kind: 'unauthorized', detail: 'revoked' })

    let result: Awaited<ReturnType<typeof every5Minutes>> | undefined
    const logs = await captureLogs(async () => {
      result = await every5Minutes(t.services)
    })

    expect(result?.steps.deliverAlerts).toBe('failed')
    expect(result?.clean).toBe(false)
    expect(await lastSuccess('every-5-minutes')).toBeNull()
    expect(t.ping.urls()).toEqual([])
    expect(logs).toMatch(/"level":"error".*alerts_undeliverable/)
  })

  test('one alert channel down while the other delivers: the run stays clean', async () => {
    await raiseDirect({ kind: 'sync_failing', source: 'pull' }, NOW)
    const t = testServices(NOW)
    t.telegram.failAlways({ kind: 'unauthorized', detail: 'revoked' })

    const result = await every5Minutes(t.services)

    expect(result.steps.deliverAlerts).toBe('ok')
    expect(result.clean).toBe(true)
    expect(t.email.sent).toHaveLength(1)
    expect(t.ping.urls()).toEqual([PING_URL])
  })

  test('in production a missing monitor alone still makes the run unclean', async () => {
    const t = testServices(NOW, { isProduction: true, pingHealthcheck: null })

    let result: Awaited<ReturnType<typeof every5Minutes>> | undefined
    const logs = await captureLogs(async () => {
      result = await every5Minutes(t.services)
    })

    expect(Object.values(result?.steps ?? {})).not.toContain('failed')
    expect(result?.clean).toBe(false)
    expect(await lastSuccess('every-5-minutes')).toBeNull()
    expect(logs).toMatch(
      /required_integration_missing.*"integration":"healthcheck"/,
    )
  })

  test('paused door codes and guest messages make no call, report paused, and the run still counts with no stale door-code job', async () => {
    const stayId = await bookedStayWithKeypad()
    await completeCheckIn(stayId, NOW)
    const t = testServices(NOW, {
      doorCodesEnabled: false,
      guestMessagesEnabled: false,
      startedAt: new Date(NOW.getTime() - 120 * 60_000),
    })

    let result: Awaited<ReturnType<typeof every5Minutes>> | undefined
    const logs = await captureLogs(async () => {
      result = await every5Minutes(t.services)
    })

    expect(result?.steps).toMatchObject({
      reconcileAccess: 'paused',
      sendCodeMessages: 'paused',
    })
    expect(result?.clean).toBe(true)
    expect(t.provider.calls).toEqual([])
    expect(t.messenger.attempts).toBe(0)
    expect(logs).toMatch(/step_paused.*"pause":"door_codes"/)
    expect(logs).toMatch(/step_paused.*"pause":"guest_messages"/)
    expect(await lastSuccess('reconcile-access')).toBeNull()
    expect(await lastSuccess('every-5-minutes')).toBe(NOW_ISO)
    expect(t.ping.urls()).toEqual([PING_URL])
    const stale = (await openRows()).filter((r) => r.kind === 'job_stale')
    expect(stale.map((r) => r.dedupeKey)).not.toContain(
      'job_stale:reconcile-access',
    )
  })

  test("the owner's pause settings stop the door codes and the chat messages exactly as the environment switches do", async () => {
    const stayId = await bookedStayWithKeypad()
    await completeCheckIn(stayId, NOW)
    await putSetting('automation.door_codes_paused', true)
    await putSetting('automation.guest_messages_paused', true)
    const t = testServices(NOW, {
      startedAt: new Date(NOW.getTime() - 120 * 60_000),
    })

    let result: Awaited<ReturnType<typeof every5Minutes>> | undefined
    const logs = await captureLogs(async () => {
      result = await every5Minutes(t.services)
    })

    expect(result?.steps).toMatchObject({
      reconcileAccess: 'paused',
      sendCodeMessages: 'paused',
    })
    expect(result?.clean).toBe(true)
    expect(t.provider.calls).toEqual([])
    expect(t.messenger.attempts).toBe(0)
    expect(logs).toMatch(/step_paused.*"pause":"door_codes".*"by":"setting"/)
    expect(logs).toMatch(
      /step_paused.*"pause":"guest_messages".*"by":"setting"/,
    )
    expect(await lastSuccess('reconcile-access')).toBeNull()
    expect(await lastSuccess('every-5-minutes')).toBe(NOW_ISO)
    const stale = (await openRows()).filter((r) => r.kind === 'job_stale')
    expect(stale.map((r) => r.dedupeKey)).not.toContain(
      'job_stale:reconcile-access',
    )
  })

  test("unticking the owner's pause resumes them: the next run makes the code and sends it in the chat", async () => {
    const stayId = await bookedStayWithKeypad()
    await completeCheckIn(stayId, NOW)
    await putSetting('automation.door_codes_paused', true)
    await putSetting('automation.guest_messages_paused', true)
    const t = testServices(NOW)
    await every5Minutes(t.services)
    expect(t.provider.calls).toEqual([])

    await putSetting('automation.door_codes_paused', false)
    await putSetting('automation.guest_messages_paused', false)
    // Two runs on the same keypad and chat: the code is made, confirmed on a keypad read, then sent.
    const resumed = await every5Minutes(t.services)
    await every5Minutes(
      testServices(
        minutesAfter(NOW, 5),
        { guestMessenger: t.messenger },
        t.provider,
      ).services,
    )

    expect(resumed.steps).toMatchObject({
      reconcileAccess: 'ok',
      sendCodeMessages: 'ok',
    })
    expect(t.provider.calls.map((c) => c.method)).toContain('createCode')
    expect(t.messenger.attempts).toBeGreaterThan(0)
    expect(await lastSuccess('reconcile-access')).not.toBeNull()
  })

  test('paused door codes hold the repeats of door-code alerts (nothing re-checks them) and resume them when unpaused', async () => {
    // Both repeat until acknowledged; only the reconciler re-checks the first, a guest reported the second.
    const doorCode = await raiseDirect(
      { kind: 'code_unconfirmed', stay: fakeStayRef() },
      NOW,
    )
    const guestReport = await raiseDirect(
      { kind: 'code_not_working', stay: fakeStayRef() },
      NOW,
    )
    // One pair of channels across the runs, so the sends add up.
    const { services: first, telegram } = testServices(NOW)
    const at = (now: Date, doorCodesEnabled: boolean) =>
      testServices(now, { doorCodesEnabled, notifiers: first.notifiers })
        .services
    const sentCount = (id: string) =>
      telegram.sent.filter((m) => m.idempotencyKey?.startsWith(`${id}:`)).length
    const later = minutesAfter(NOW, 10)

    await every5Minutes(at(NOW, false))
    await every5Minutes(at(later, false))

    expect(sentCount(guestReport.id)).toBe(2)
    expect(sentCount(doorCode.id)).toBe(1)

    await every5Minutes(at(later, true))

    expect(sentCount(doorCode.id)).toBe(2)
  })

  test('paused door codes still judge the stay and settings alerts (stay_unassigned, times_not_set) with no keypad call: they are sent, repeat while they hold and resolve once fixed', async () => {
    await clearStayTimes()
    await bookedStayWithKeypad()
    const unplaced = await insertStay({ apartmentId: null })
    const doorCode = await raiseDirect(
      { kind: 'code_unconfirmed', stay: fakeStayRef() },
      NOW,
    )
    const { services: first, telegram, provider } = testServices(NOW)
    const paused = (now: Date) =>
      testServices(
        now,
        { doorCodesEnabled: false, notifiers: first.notifiers },
        provider,
      ).services
    const open = async () => (await openRows()).map((r) => r.kind).sort()
    const sentOf = (kind: string) =>
      telegram.sent.filter((m) => m.idempotencyKey?.startsWith(kind)).length

    const raised = await every5Minutes(paused(NOW))
    await every5Minutes(paused(minutesAfter(NOW, 10)))

    expect(raised.steps.reconcileAccess).toBe('paused')
    expect(await open()).toEqual(
      expect.arrayContaining([
        'code_unconfirmed',
        'stay_unassigned',
        'times_not_set',
      ]),
    )
    const timesAlert = (await openRows()).find(
      (r) => r.kind === 'times_not_set',
    )
    expect(sentOf(`${timesAlert?.id}:`)).toBe(2)
    const unassignedAlert = (await openRows()).find(
      (r) => r.kind === 'stay_unassigned',
    )
    expect(unassignedAlert).toBeDefined()
    expect(sentOf(`${unassignedAlert?.id}:`)).toBeGreaterThan(0)

    // The owner sets the times in Settings and the unplaced booking is cancelled in Beds24, both during the pause.
    await putStayTimes()
    await updateStay(unplaced.id, { status: 'cancelled' })
    await every5Minutes(paused(minutesAfter(NOW, 15)))

    const still = await open()
    expect(still).not.toContain('times_not_set')
    expect(still).not.toContain('stay_unassigned')
    expect(still).toContain('code_unconfirmed')
    expect(
      (await openRows()).find((r) => r.kind === 'code_unconfirmed')?.id,
    ).toBe(doorCode.id)
    expect(provider.calls).toEqual([])
  })

  test('paused door codes with a guest arriving within a day: the pause reminder is raised, repeats while paused, and resolves when unpaused', async () => {
    await bookedStayWithKeypad()
    await putSetting('automation.door_codes_paused', true)
    // Check-in 2027-01-10 15:00 Sofia is 23 hours ahead.
    const soon = minutesAfter(NOW, 120)
    const { services: first, telegram } = testServices(soon)
    const at = (now: Date) =>
      testServices(now, { notifiers: first.notifiers }).services
    const reminders = () =>
      telegram.sent.filter((m) => m.title === 'Door codes are paused')

    const raised = await every5Minutes(at(soon))
    await every5Minutes(at(minutesAfter(soon, 10)))

    expect(raised.clean).toBe(true)
    const open = (await openRows()).filter(
      (r) => r.kind === 'door_codes_paused',
    )
    expect(open.map((r) => r.severity)).toEqual(['urgent'])
    expect(reminders()).toHaveLength(2)

    await putSetting('automation.door_codes_paused', false)
    await every5Minutes(at(minutesAfter(soon, 15)))

    expect(
      (await openRows()).filter((r) => r.kind === 'door_codes_paused'),
    ).toEqual([])
  })

  test('in production the missing integrations also raise job_stale once their jobs are overdue', async () => {
    const t = testServices(NOW, {
      isProduction: true,
      access: null,
      bookingSource: null,
      guestMessenger: null,
      startedAt: new Date(NOW.getTime() - 120 * 60_000),
    })

    await every5Minutes(t.services)

    const stale = (await openRows()).filter((r) => r.kind === 'job_stale')
    expect(stale.length).toBeGreaterThan(0)
  })

  test('with Beds24 writes off the link write-back and the chat messages make no call and the run still counts', async () => {
    await bookedStayWithKeypad()
    const t = testServices(NOW, { beds24WritesEnabled: false })

    let result: Awaited<ReturnType<typeof every5Minutes>> | undefined
    const logs = await captureLogs(async () => {
      result = await every5Minutes(t.services)
    })

    expect(result?.steps).toMatchObject({
      sendCodeMessages: 'skipped',
      writeBackLinks: 'skipped',
    })
    expect(t.messenger.attempts).toBe(0)
    expect(t.source.calls().map((c) => c.method)).not.toContain(
      'writeGuestLink',
    )
    expect(logs).toMatch(/beds24_writes_off.*write-back-links/)
    expect(await lastSuccess('write-back-links')).toBeNull()
    expect(await lastSuccess('every-5-minutes')).toBe(NOW_ISO)
    expect(t.ping.urls()).toEqual([PING_URL])
  })

  test('a stay with no written link raises link_missing where Beds24 writes are possible, and not where they are off or there is no Beds24', async () => {
    await putSetting('links.cutover_on', '2000-01-01')
    await insertPoint({ deviceId: KEYPAD_A10 })
    await insertStay()
    const kinds = async () => (await openRows()).map((r) => r.kind)

    await every5Minutes(
      testServices(NOW, { beds24WritesEnabled: false }).services,
    )
    expect(await kinds()).not.toContain('link_missing')

    await every5Minutes(testServices(NOW, { bookingSource: null }).services)
    expect(await kinds()).not.toContain('link_missing')

    await every5Minutes(testServices(NOW).services)
    expect(await kinds()).toContain('link_missing')

    await every5Minutes(
      testServices(NOW, { beds24WritesEnabled: false }).services,
    )
    expect(await kinds()).not.toContain('link_missing')
  })

  test('a failed ping is a log line only, without the ping URL', async () => {
    const refused = recordingFetch(500)
    const t = testServices(NOW, {
      pingHealthcheck: () =>
        pingHealthcheck({ url: PING_URL, fetchImpl: refused.fetchImpl }),
    })

    let result: Awaited<ReturnType<typeof every5Minutes>> | undefined
    const logs = await captureLogs(async () => {
      result = await every5Minutes(t.services)
    })

    expect(result?.pinged).toBe(false)
    expect(refused.urls()).toEqual([PING_URL])
    expect(await lastSuccess('every-5-minutes')).toBe(NOW_ISO)
    expect(logs).toContain('healthcheck_ping_failed')
    expect(logs).not.toContain('check-id')
  })
})

test('pausing guest messages also holds direct link sends without masking other jobs', async () => {
  const t = testServices(NOW, {
    guestLinkChatEnabled: true,
    guestMessagesEnabled: false,
  })
  const result = await every5Minutes(t.services)
  expect(result.steps.writeBackLinks).toBe('paused')
  expect(result.steps.sendCodeMessages).toBe('paused')
  expect(result.steps.reconcileAccess).toBe('ok')
  expect(t.source.writtenLinks()).toHaveLength(0)
  expect(result.clean).toBe(true)
})
