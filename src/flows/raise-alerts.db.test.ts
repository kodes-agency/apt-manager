// The alerts step against a real Postgres: facts from each source over several runs, and the stored alert rows checked
// after each run (raise once, unchanged on repeat, resolve when gone, upgrade in place, sources keep to their kinds).
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { newId, stayShortId } from '#/shared/ids'
import {
  A10_ID,
  A11_ID,
  captureLogs,
  db,
  insertPoint,
  insertStay,
} from './access-flows.test-support'
import {
  ADMIN_ORIGIN,
  LEAD_NAME,
  alertRows,
  openRows,
  raiseDeps,
  raiseDirect,
  resetAlertTables,
  setLeadName,
} from './alert-flows.test-support'
import { raiseAlertsFrom } from './raise-alerts'

const NOW = new Date('2027-01-01T10:00:00Z')
const DEVICE = 'C1D2E3F4A5B6'
const hoursAfter = (from: Date, hours: number): Date =>
  new Date(from.getTime() + hours * 3_600_000)

beforeEach(resetAlertTables)
afterAll(async () => {
  await resetAlertTables()
  await db.$client.end()
})

describe('raiseAlertsFrom', () => {
  test('a fact raises one alert with the stay short id and the admin link, and nothing personal', async () => {
    const stay = await insertStay()
    await setLeadName(stay.id, LEAD_NAME)
    const signal = {
      kind: 'code_unconfirmed',
      stayId: stay.id,
      accessPointId: newId(),
    } as const

    const result = await raiseAlertsFrom(
      'reconcile_access',
      [signal],
      raiseDeps(NOW),
    )

    expect(result).toMatchObject({ created: 1, resolved: 0, dropped: 0 })
    const row = (await alertRows()).at(0)
    expect(row).toMatchObject({
      kind: 'code_unconfirmed',
      severity: 'urgent',
      repeats: 1,
      dedupeKey: `code_unconfirmed:${stay.id}`,
      resolved: false,
    })
    expect(row?.title).toContain(stayShortId(stay.bookingId))
    expect(row?.body).toContain('A10')
    expect(row?.body.split('\n').at(-1)).toBe(
      `${ADMIN_ORIGIN}/admin/stays/${stay.id}`,
    )
    expect(JSON.stringify(row)).not.toContain('Zlatomira')
  })

  test('the same fact on the next run changes nothing; a fact no longer reported resolves it', async () => {
    const stay = await insertStay()
    const signal = { kind: 'stay_unassigned', stayId: stay.id } as const

    await raiseAlertsFrom('reconcile_access', [signal], raiseDeps(NOW))
    const again = await raiseAlertsFrom(
      'reconcile_access',
      [signal],
      raiseDeps(hoursAfter(NOW, 1)),
    )
    expect(again).toMatchObject({ created: 0, unchanged: 1, resolved: 0 })
    expect(await alertRows()).toHaveLength(1)

    const gone = await raiseAlertsFrom(
      'reconcile_access',
      [],
      raiseDeps(hoursAfter(NOW, 2)),
    )
    expect(gone.resolved).toBe(1)
    expect(await openRows()).toHaveLength(0)
  })

  test('a link failure far from arrival is normal and becomes urgent in place as arrival nears', async () => {
    const stay = await insertStay({
      arrivalOn: '2027-01-10',
      departureOn: '2027-01-12',
    })
    const signal = {
      stayId: stay.id,
      linkId: newId(),
      arrivalOn: '2027-01-10',
      checkInAt: new Date('2027-01-10T13:00:00Z'),
      writeAttempts: 3,
    }

    await raiseAlertsFrom('link_write', [signal], raiseDeps(NOW))
    const first = (await alertRows()).at(0)
    expect(first).toMatchObject({
      kind: 'link_not_written',
      severity: 'normal',
    })

    const near = new Date('2027-01-08T12:00:00Z') // 49 h before check-in: within 72 h
    const upgraded = await raiseAlertsFrom(
      'link_write',
      [signal],
      raiseDeps(near),
    )

    expect(upgraded).toMatchObject({ upgraded: 1, created: 0 })
    const rows = await alertRows()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ id: first?.id, severity: 'urgent' })
  })

  test('a source resolves only its own kinds', async () => {
    const stay = await insertStay()
    await raiseAlertsFrom(
      'link_write',
      [
        {
          stayId: stay.id,
          linkId: newId(),
          arrivalOn: '2027-01-10',
          checkInAt: null,
          writeAttempts: 3,
        },
      ],
      raiseDeps(NOW),
    )
    await raiseAlertsFrom('job_health', [], raiseDeps(NOW))
    await raiseAlertsFrom('reconcile_access', [], raiseDeps(NOW))
    await raiseAlertsFrom('time_checks', [], raiseDeps(NOW))

    expect((await openRows()).map((r) => r.kind)).toEqual(['link_not_written'])
  })

  test('kinds the run could not check keep their open alerts', async () => {
    await insertPoint({ deviceId: DEVICE })
    await raiseAlertsFrom(
      'reconcile_access',
      [{ kind: 'device_missing', deviceId: DEVICE }],
      raiseDeps(NOW),
    )

    const skipped = await raiseAlertsFrom(
      'reconcile_access',
      [],
      raiseDeps(hoursAfter(NOW, 1)),
      { uncheckedKinds: ['device_missing'] },
    )

    expect(skipped.resolved).toBe(0)
    expect((await openRows()).map((r) => r.dedupeKey)).toEqual([
      `device_missing:switchbot:device:${DEVICE}`,
    ])
  })

  test('keys the run could not check keep their open alerts; other keys of the kind resolve', async () => {
    const judged = await insertStay()
    const locked = await insertStay()
    const failure = (stayId: string) => ({
      stayId,
      linkId: newId(),
      arrivalOn: '2027-01-10',
      checkInAt: null,
      writeAttempts: 3,
    })
    await raiseAlertsFrom(
      'link_write',
      [failure(judged.id), failure(locked.id)],
      raiseDeps(NOW),
    )

    const next = await raiseAlertsFrom(
      'link_write',
      [],
      raiseDeps(hoursAfter(NOW, 1)),
      { uncheckedKeys: [`link_not_written:${locked.id}`] },
    )

    expect(next.resolved).toBe(1)
    expect((await openRows()).map((r) => r.dedupeKey)).toEqual([
      `link_not_written:${locked.id}`,
    ])
  })

  describe('device_offline judged per device', () => {
    const OTHER = 'D1E2F3A4B5C6'
    const offline = (deviceId: string, device: 'hub' | 'keypad') =>
      ({ kind: 'device_offline', deviceId, device }) as const

    test('only the apartment of a device that answered has its device_offline alerts resolved', async () => {
      await insertPoint({ deviceId: DEVICE, apartmentId: A10_ID })
      await insertPoint({ deviceId: OTHER, apartmentId: A11_ID })
      await raiseAlertsFrom(
        'reconcile_access',
        [offline(DEVICE, 'hub'), offline(OTHER, 'hub')],
        raiseDeps(NOW),
      )

      const next = await raiseAlertsFrom(
        'reconcile_access',
        [],
        raiseDeps(hoursAfter(NOW, 1)),
        { uncheckedKinds: ['device_offline'], answeredDeviceIds: [DEVICE] },
      )

      expect(next.resolved).toBe(1)
      expect((await openRows()).map((r) => r.dedupeKey)).toEqual([
        'device_offline:A11:hub',
      ])
    })

    test('a device that answered but is reported offline again in the same run stays open', async () => {
      await insertPoint({ deviceId: DEVICE, apartmentId: A10_ID })
      await raiseAlertsFrom(
        'reconcile_access',
        [offline(DEVICE, 'keypad')],
        raiseDeps(NOW),
      )

      const next = await raiseAlertsFrom(
        'reconcile_access',
        [offline(DEVICE, 'keypad')],
        raiseDeps(hoursAfter(NOW, 1)),
        { uncheckedKinds: ['device_offline'], answeredDeviceIds: [DEVICE] },
      )

      expect(next.resolved).toBe(0)
      expect(await openRows()).toHaveLength(1)
    })
  })

  test('a device id of the wrong shape is logged by kind and dropped, never stored', async () => {
    const logs = await captureLogs(async () => {
      const result = await raiseAlertsFrom(
        'daily_access',
        [
          {
            kind: 'keypad_nearly_full',
            deviceId: 'dev-a10',
            codeCount: 90,
            codeLimit: 100,
          },
        ],
        raiseDeps(NOW),
      )
      expect(result).toMatchObject({ created: 0, dropped: 1 })
    })

    expect(await alertRows()).toHaveLength(0)
    expect(logs).toContain('"event":"alert_fact_dropped"')
    expect(logs).toContain('"kind":"keypad_nearly_full"')
    expect(logs).not.toContain('dev-a10')
  })

  test('a low battery is raised for the apartment of its keypad', async () => {
    await insertPoint({ deviceId: DEVICE, apartmentId: A10_ID })

    await raiseAlertsFrom(
      'daily_access',
      [{ kind: 'battery_low', deviceId: DEVICE }],
      raiseDeps(NOW),
    )

    expect(await alertRows()).toEqual([
      expect.objectContaining({
        kind: 'battery_low',
        dedupeKey: 'battery_low:A10:keypad',
      }),
    ])
  })

  test('a fact about a stay that does not exist is dropped', async () => {
    const result = await raiseAlertsFrom(
      'reconcile_access',
      [{ kind: 'window_invalid', stayId: newId() }],
      raiseDeps(NOW),
    )

    expect(result).toMatchObject({ created: 0, dropped: 1 })
    expect(await alertRows()).toHaveLength(0)
  })

  test('a chat send that keeps failing raises code_chat_failed for the stay; a run without it resolves it', async () => {
    const stay = await insertStay()

    await raiseAlertsFrom(
      'code_chat',
      [{ kind: 'code_chat_failed', stayId: stay.id }],
      raiseDeps(NOW),
    )
    const row = (await openRows()).at(0)
    expect(row).toMatchObject({
      kind: 'code_chat_failed',
      severity: 'normal',
      dedupeKey: `code_chat_failed:${stay.id}`,
    })

    const sent = await raiseAlertsFrom(
      'code_chat',
      [],
      raiseDeps(hoursAfter(NOW, 1)),
    )
    expect(sent.resolved).toBe(1)
  })

  test('an ignored booking raises one alert per booking about the booking; it resolves when no longer reported', async () => {
    const fact = {
      kind: 'booking_ignored',
      bookingId: 87654321,
      roomId: null,
      reason: 'other_property',
    } as const

    await raiseAlertsFrom('beds24_ignored', [fact, fact], raiseDeps(NOW))
    const rows = await openRows()
    expect(rows.map((r) => r.dedupeKey)).toEqual(['booking_ignored:87654321'])
    expect(rows[0]?.body.split('\n').at(-1)).toBe(
      `${ADMIN_ORIGIN}/admin/alerts`,
    )

    const applied = await raiseAlertsFrom(
      'beds24_ignored',
      [],
      raiseDeps(hoursAfter(NOW, 1)),
    )
    expect(applied.resolved).toBe(1)
  })

  test('the pull resolves its own sync alert and leaves a webhook one open', async () => {
    await raiseDirect({ kind: 'sync_failing', source: 'webhook' }, NOW)
    await raiseAlertsFrom('pull', [{ kind: 'sync_failing' }], raiseDeps(NOW))
    expect(await openRows()).toHaveLength(2)

    const ok = await raiseAlertsFrom('pull', [], raiseDeps(hoursAfter(NOW, 1)))

    expect(ok.resolved).toBe(1)
    expect((await openRows()).map((r) => r.dedupeKey)).toEqual([
      'sync_failing:beds24:webhook',
    ])
  })

  test('a refused subject (bad admin origin) keeps the open alert instead of resolving it', async () => {
    const stay = await insertStay()
    const signal = {
      kind: 'pin_unavailable',
      stayId: stay.id,
      accessPointId: newId(),
    } as const
    await raiseAlertsFrom('reconcile_access', [signal], raiseDeps(NOW))

    const refused = await captureLogs(async () => {
      const result = await raiseAlertsFrom(
        'reconcile_access',
        [signal],
        raiseDeps(NOW, { adminOrigin: 'https://admin.example.test/x' }),
      )
      expect(result).toMatchObject({ resolved: 0, dropped: 1 })
    })

    expect(refused).toContain('"event":"alert_fact_refused"')
    expect(await openRows()).toHaveLength(1)
  })

  test('no personal data reaches the alerts or the log lines', async () => {
    const stay = await insertStay()
    await setLeadName(stay.id, LEAD_NAME)
    const logs = await captureLogs(async () => {
      await raiseAlertsFrom(
        'reconcile_access',
        [
          { kind: 'stay_unassigned', stayId: stay.id },
          {
            kind: 'held_code',
            grantId: newId(),
            stayId: stay.id,
            overlapsAnotherStay: true,
          },
          {
            kind: 'code_changed',
            stayId: stay.id,
            withinProtectionWindow: true,
          },
        ],
        raiseDeps(NOW),
      )
    })

    const stored = JSON.stringify(await alertRows())
    for (const text of [stored, logs]) {
      expect(text).not.toContain('Zlatomira')
      expect(text).not.toContain('Vasileva')
    }
    expect(logs).toContain('"event":"alerts_raised"')
  })
})
