// The delivery step against a real Postgres and the fake notifiers: first sends, per-channel failures and retries,
// urgent repeats until acknowledged (mode 1) or resolved (mode 2), a channel that is not configured, and what the
// messages, stored rows and log lines may contain.
import { sql } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { createFakeNotifier } from '#/integrations/fakes/notifier'
import type { FakeNotifier } from '#/integrations/fakes/notifier'
import {
  acknowledgeAlert,
  resolveAlertsByDedupeKey,
} from '#/modules/alerts/index.server'
import type { Alert } from '#/modules/alerts/index.server'
import type { Notifier, NotifyMessage } from '#/modules/alerts'
import { captureLogs, db, insertStay } from './access-flows.test-support'
import {
  ADMIN_ORIGIN,
  LEAD_NAME,
  alertById,
  fakeStayRef,
  raiseDeps,
  raiseDirect,
  resetAlertTables,
  setLeadName,
} from './alert-flows.test-support'
import { acknowledgeAlertByOwner } from './acknowledge-alert'
import { deliverAlerts } from './deliver-alerts'
import type { DeliverAlertsDeps } from './deliver-alerts'
import { raiseAlertsFrom } from './raise-alerts'

const T0 = new Date('2027-01-10T08:00:00Z')
const minutesAfter = (m: number): Date => new Date(T0.getTime() + m * 60_000)
const DOWN = { kind: 'network', detail: 'connection reset' } as const

interface Channels {
  readonly telegram: FakeNotifier
  readonly email: FakeNotifier
}

const channels = (): Channels => ({
  telegram: createFakeNotifier('telegram'),
  email: createFakeNotifier('email'),
})

function deps(
  now: Date,
  notifiers: DeliverAlertsDeps['notifiers'],
  over: Partial<DeliverAlertsDeps> = {},
): DeliverAlertsDeps {
  return {
    db,
    now: () => now,
    repeatMinutes: 10,
    adminOrigin: ADMIN_ORIGIN,
    notifiers,
    ...over,
  }
}

beforeEach(resetAlertTables)
afterAll(async () => {
  await resetAlertTables()
  await db.$client.end()
})

describe('deliverAlerts', () => {
  test('pending and repeated alerts use the current site on both channels without changing the saved message', async () => {
    const previousAdminOrigin = 'https://previous.example.test'
    const stay = fakeStayRef()
    const row = await raiseDirect(
      { kind: 'code_unconfirmed', stay },
      T0,
      previousAdminOrigin,
    )
    const fakes = channels()
    const current = `${ADMIN_ORIGIN}/admin/stays/${stay.id}`
    const previous = `${previousAdminOrigin}/admin/stays/${stay.id}`
    expect(row.body).toContain(previous)

    await deliverAlerts(deps(T0, fakes, { previousAdminOrigin }))
    await deliverAlerts(deps(minutesAfter(15), fakes, { previousAdminOrigin }))

    for (const channel of [fakes.telegram, fakes.email]) {
      expect(channel.sent.length).toBeGreaterThan(0)
      for (const sent of channel.sent) {
        expect(sent.adminUrl).toBe(current)
        expect(sent.text).toBe(row.body.replace(previous, current))
      }
    }
    expect(fakes.telegram.sent).toHaveLength(2)
    expect((await alertById(row.id)).body).toBe(row.body)
  })

  test('an urgent alert goes to both channels; a failed one is kept, retried next run, the other not re-sent', async () => {
    const alert = await raiseDirect({ kind: 'times_not_set' }, T0)
    const fakes = channels()
    fakes.telegram.failNext(DOWN)

    const first = await deliverAlerts(deps(T0, fakes))

    expect(first).toMatchObject({ sent: 1, failed: 1 })
    expect(fakes.email.sent).toHaveLength(1)
    expect(await alertById(alert.id)).toMatchObject({
      telegramSentAt: null,
      emailSentAt: T0,
      deliveryError: 'telegram: network',
    })

    const second = await deliverAlerts(deps(minutesAfter(5), fakes))

    expect(second).toMatchObject({ sent: 1, failed: 0, repeated: 0 })
    expect(fakes.telegram.sent).toHaveLength(1)
    expect(fakes.email.sent).toHaveLength(1)
    expect(await alertById(alert.id)).toMatchObject({
      telegramSentAt: minutesAfter(5),
      deliveryError: null,
    })

    const third = await deliverAlerts(deps(minutesAfter(6), fakes))
    expect(third.sent).toBe(0)
  })

  test('a failing Beds24 sync goes to Telegram and email, once', async () => {
    await raiseDirect({ kind: 'sync_failing', source: 'pull' }, T0)
    const fakes = channels()

    await deliverAlerts(deps(T0, fakes))
    await deliverAlerts(deps(minutesAfter(30), fakes))

    expect(fakes.telegram.sent).toHaveLength(1)
    expect(fakes.email.sent).toEqual([
      expect.objectContaining({ urgency: 'urgent' }),
    ])
  })

  test('a normal alert goes by email only', async () => {
    await raiseDirect(
      { kind: 'job_stale', job: 'daily-checks', minutesSinceSuccess: 1500 },
      T0,
    )
    const fakes = channels()

    await deliverAlerts(deps(T0, fakes))

    expect(fakes.telegram.attempts).toBe(0)
    expect(fakes.email.sent).toEqual([
      expect.objectContaining({ urgency: 'normal' }),
    ])
  })

  test('mode 1 repeats on Telegram every repeatMinutes until acknowledged', async () => {
    const alert = await raiseDirect({ kind: 'times_not_set' }, T0)
    const fakes = channels()
    await deliverAlerts(deps(T0, fakes))

    await deliverAlerts(deps(minutesAfter(9), fakes))
    expect(fakes.telegram.sent).toHaveLength(1)

    const repeat = await deliverAlerts(deps(minutesAfter(10), fakes))
    expect(repeat).toMatchObject({ sent: 1, repeated: 1 })
    expect(fakes.telegram.sent).toHaveLength(2)
    expect(fakes.email.sent).toHaveLength(1)

    await acknowledgeAlertByOwner(alert.id, {
      db,
      now: () => minutesAfter(12),
    })
    await deliverAlerts(deps(minutesAfter(20), fakes))
    expect(fakes.telegram.sent).toHaveLength(2)
  })

  test('held repeats wait while the hold lasts and go on the first run after it; first sends are never held', async () => {
    const held = await raiseDirect({ kind: 'times_not_set' }, T0)
    await raiseDirect({ kind: 'code_not_working', stay: fakeStayRef() }, T0)
    const fakes = channels()
    const holdRepeats = (a: Alert) => a.id === held.id
    const heldSends = () =>
      fakes.telegram.sent.filter((m) =>
        m.idempotencyKey?.startsWith(`${held.id}:`),
      ).length

    const first = await deliverAlerts(deps(T0, fakes, { holdRepeats }))
    expect(first).toMatchObject({ sent: 4, repeatsHeld: 0 })

    const during = await deliverAlerts(
      deps(minutesAfter(10), fakes, { holdRepeats }),
    )
    expect(during).toMatchObject({ repeated: 1, repeatsHeld: 1 })
    expect(heldSends()).toBe(1)

    const after = await deliverAlerts(deps(minutesAfter(15), fakes))
    expect(after).toMatchObject({ repeated: 1, repeatsHeld: 0 })
    expect(heldSends()).toBe(2)
  })

  test('an urgent alert repeats by email at most every 30 minutes when only email is configured, and stops on acknowledge', async () => {
    const alert = await raiseDirect({ kind: 'times_not_set' }, T0)
    const email = createFakeNotifier('email')

    await deliverAlerts(deps(T0, { email }))
    expect(email.sent).toHaveLength(1)

    await deliverAlerts(deps(minutesAfter(10), { email }))
    await deliverAlerts(deps(minutesAfter(29), { email }))
    expect(email.sent).toHaveLength(1)

    const repeat = await deliverAlerts(deps(minutesAfter(30), { email }))
    expect(repeat).toMatchObject({ sent: 1, repeated: 1 })
    expect(email.sent).toHaveLength(2)
    expect(email.sent[1]?.idempotencyKey).not.toBe(
      email.sent[0]?.idempotencyKey,
    )

    await deliverAlerts(deps(minutesAfter(55), { email }))
    expect(email.sent).toHaveLength(2)
    await deliverAlerts(deps(minutesAfter(60), { email }))
    expect(email.sent).toHaveLength(3)

    await acknowledgeAlertByOwner(alert.id, {
      db,
      now: () => minutesAfter(62),
    })
    await deliverAlerts(deps(minutesAfter(90), { email }))
    expect(email.sent).toHaveLength(3)
  })

  test('a repeat setting above 30 minutes is kept for email repeats', async () => {
    await raiseDirect({ kind: 'times_not_set' }, T0)
    const email = createFakeNotifier('email')
    await deliverAlerts(deps(T0, { email }, { repeatMinutes: 45 }))

    await deliverAlerts(
      deps(minutesAfter(30), { email }, { repeatMinutes: 45 }),
    )
    expect(email.sent).toHaveLength(1)
    await deliverAlerts(
      deps(minutesAfter(45), { email }, { repeatMinutes: 45 }),
    )
    expect(email.sent).toHaveLength(2)
  })

  test('mode 2 repeats until resolved; acknowledging does not stop it', async () => {
    const alert = await raiseDirect(
      { kind: 'held_code', stay: fakeStayRef(), overlapsAnotherStay: true },
      T0,
    )
    expect(alert.repeats).toBe(2)
    const fakes = channels()
    await deliverAlerts(deps(T0, fakes))
    await acknowledgeAlertByOwner(alert.id, { db, now: () => minutesAfter(1) })

    await deliverAlerts(deps(minutesAfter(10), fakes))
    await deliverAlerts(deps(minutesAfter(20), fakes))
    expect(fakes.telegram.sent).toHaveLength(3)

    await resolveAlertsByDedupeKey(db, alert.dedupeKey, minutesAfter(25))
    await deliverAlerts(deps(minutesAfter(30), fakes))
    expect(fakes.telegram.sent).toHaveLength(3)
  })

  test('a failed repeat is tried again on the next run', async () => {
    await raiseDirect({ kind: 'times_not_set' }, T0)
    const fakes = channels()
    await deliverAlerts(deps(T0, fakes))
    fakes.telegram.failNext(DOWN)

    const failed = await deliverAlerts(deps(minutesAfter(10), fakes))
    expect(failed).toMatchObject({ sent: 0, failed: 1 })

    const retried = await deliverAlerts(deps(minutesAfter(15), fakes))
    expect(retried).toMatchObject({ sent: 1, repeated: 1 })
  })

  test('a channel that is not configured is counted, not an error, and the other channel still goes', async () => {
    const alert = await raiseDirect({ kind: 'times_not_set' }, T0)
    const email = createFakeNotifier('email')

    const result = await deliverAlerts(deps(T0, { email }))

    expect(result).toMatchObject({ sent: 1, failed: 0, notConfigured: 1 })
    expect(await alertById(alert.id)).toMatchObject({
      telegramSentAt: null,
      emailSentAt: T0,
      deliveryError: null,
    })
  })

  test('the admin link is a button only on an https origin; each attempt has its own idempotency key', async () => {
    const alert = await raiseDirect({ kind: 'times_not_set' }, T0)
    const fakes = channels()
    fakes.email.failNext(DOWN)

    await deliverAlerts(deps(T0, fakes))
    await deliverAlerts(deps(minutesAfter(5), fakes))

    expect(fakes.telegram.sent[0]).toMatchObject({
      adminUrl: `${ADMIN_ORIGIN}/admin/settings`,
      idempotencyKey: `${alert.id}:telegram:1`,
    })
    expect(fakes.email.sent[0]?.idempotencyKey).toBe(`${alert.id}:email:6`)

    await resetAlertTables()
    const local = 'http://localhost:3000'
    await raiseDirect({ kind: 'times_not_set' }, T0, local)
    const plain = channels()
    await deliverAlerts(deps(T0, plain, { adminOrigin: local }))
    expect(plain.telegram.sent[0]?.adminUrl).toBeUndefined()
    expect(plain.telegram.sent[0]?.text).toContain(`${local}/admin/settings`)
  })

  test('a notifier that throws is recorded as a failure and the other channel is still delivered', async () => {
    await raiseDirect({ kind: 'times_not_set' }, T0)
    const email = createFakeNotifier('email')
    const telegram = {
      channel: 'telegram' as const,
      send: () => Promise.reject(new Error('boom')),
    }

    const result = await deliverAlerts(deps(T0, { telegram, email }))

    expect(result).toMatchObject({ sent: 1, failed: 1 })
    expect(email.sent).toHaveLength(1)
  })

  test('no personal data or token in any message, stored alert or log line', async () => {
    const stay = await insertStay()
    await setLeadName(stay.id, LEAD_NAME)
    const fakes = channels()
    fakes.telegram.failNext({ kind: 'unauthorized', detail: 'bad bot token' })

    const logs = await captureLogs(async () => {
      await raiseAlertsFrom(
        'reconcile_access',
        [{ kind: 'stay_unassigned', stayId: stay.id }],
        raiseDeps(T0),
      )
      await deliverAlerts(deps(T0, fakes))
      await deliverAlerts(deps(minutesAfter(10), fakes))
    })

    const stored = JSON.stringify(await db.execute(sql`select * from alert`))
    const messages = JSON.stringify([
      ...fakes.telegram.sent,
      ...fakes.email.sent,
    ])
    for (const text of [stored, messages, logs]) {
      expect(text).not.toContain('Zlatomira')
      expect(text).not.toContain('bad bot token')
      expect(text).not.toContain('/s/')
    }
    expect(logs).toContain('"event":"alert_send_failed"')
    expect(logs).toContain('"kind":"unauthorized"')
  })

  describe('a run that takes long or meets a channel that is down', () => {
    const staleJob = (
      job: 'daily-checks' | 'pull-bookings' | 'purge-expired',
    ) => raiseDirect({ kind: 'job_stale', job, minutesSinceSuccess: 1500 }, T0)

    test('stops sending once the time budget is spent and logs how many sends are left', async () => {
      await staleJob('daily-checks')
      await staleJob('pull-bookings')
      await staleJob('purge-expired')
      let clock = T0
      const fake = createFakeNotifier('email')
      // Every send takes two minutes.
      const email: Notifier = {
        channel: 'email',
        send: (message) => {
          clock = new Date(clock.getTime() + 2 * 60_000)
          return fake.send(message)
        },
      }

      const logs = await captureLogs(async () => {
        const result = await deliverAlerts(
          deps(T0, { email }, { now: () => clock }),
        )
        expect(result).toMatchObject({ sent: 2, deferred: 1 })
      })

      expect(fake.sent).toHaveLength(2)
      expect(logs).toContain('"event":"alerts_delivery_budget_spent"')
      expect(logs).toContain('"deferred":1')
    })

    test('a channel that failed with network or unauthorized is not tried again in the same run', async () => {
      await raiseDirect({ kind: 'times_not_set' }, T0)
      await raiseDirect(
        { kind: 'held_code', stay: fakeStayRef(), overlapsAnotherStay: true },
        T0,
      )
      const fakes = channels()
      fakes.telegram.failAlways({ kind: 'unauthorized', detail: 'x' })

      const result = await deliverAlerts(deps(T0, fakes))

      expect(fakes.telegram.attempts).toBe(1)
      expect(fakes.email.sent).toHaveLength(2)
      expect(result).toMatchObject({
        sent: 2,
        failed: 1,
        skippedChannelDown: 1,
      })

      fakes.telegram.succeedAgain()
      await deliverAlerts(deps(minutesAfter(5), fakes))
      expect(fakes.telegram.sent).toHaveLength(2)
    })

    test('a rate-limited channel is not tried again in the same run', async () => {
      await raiseDirect({ kind: 'times_not_set' }, T0)
      await raiseDirect(
        { kind: 'job_stale', job: 'daily-checks', minutesSinceSuccess: 1500 },
        T0,
      )
      const fakes = channels()
      fakes.email.failAlways({ kind: 'rate_limited', detail: 'daily quota' })

      const result = await deliverAlerts(deps(T0, fakes))

      expect(fakes.email.attempts).toBe(1)
      expect(result).toMatchObject({ failed: 1, skippedChannelDown: 1 })
    })

    test('every channel it tried went down before anything got through: no channel reached', async () => {
      await raiseDirect({ kind: 'times_not_set' }, T0)
      const fakes = channels()
      fakes.telegram.failAlways({ kind: 'unauthorized', detail: 'x' })
      fakes.email.failAlways(DOWN)

      const result = await deliverAlerts(deps(T0, fakes))

      expect(result).toMatchObject({
        sent: 0,
        failed: 2,
        noChannelReached: true,
      })
    })

    test('one channel down while the other delivers is not "no channel reached"', async () => {
      await raiseDirect({ kind: 'times_not_set' }, T0)
      const fakes = channels()
      fakes.telegram.failAlways({ kind: 'unauthorized', detail: 'x' })

      const result = await deliverAlerts(deps(T0, fakes))

      expect(result).toMatchObject({
        sent: 1,
        failed: 1,
        noChannelReached: false,
      })
    })

    test('nothing due is not a failure', async () => {
      const fakes = channels()
      expect((await deliverAlerts(deps(T0, fakes))).noChannelReached).toBe(
        false,
      )
    })

    // A wrong chat id comes back as `rejected` and a vendor outage as `unknown`: neither marks the channel down for
    // the run, but when every send fails nothing reached the owner all the same.
    test.each([
      ['refused (a wrong chat id or address)', 'rejected'],
      ['failed for an unknown reason (a vendor outage)', 'unknown'],
    ] as const)(
      'every send %s and nothing got through: no channel reached',
      async (_case, kind) => {
        await raiseDirect({ kind: 'times_not_set' }, T0)
        const fakes = channels()
        fakes.telegram.failAlways({ kind, detail: 'x' })
        fakes.email.failAlways({ kind, detail: 'x' })

        const result = await deliverAlerts(deps(T0, fakes))

        expect(result).toMatchObject({
          sent: 0,
          failed: 2,
          skippedChannelDown: 0,
          noChannelReached: true,
        })
      },
    )

    test('a message one channel refuses while the other delivers is not "no channel reached"', async () => {
      await raiseDirect({ kind: 'times_not_set' }, T0)
      const fakes = channels()
      fakes.telegram.failAlways({ kind: 'rejected', detail: 'chat not found' })

      const result = await deliverAlerts(deps(T0, fakes))

      expect(result).toMatchObject({
        sent: 1,
        failed: 1,
        noChannelReached: false,
      })
    })

    // The retry of a channel that keeps refusing is a log line once the other channel reached the owner, whether that
    // was in this run or an earlier one.
    test('a later run that only retries the refused channel of an alert already delivered is not "no channel reached"', async () => {
      await raiseDirect({ kind: 'sync_failing', source: 'pull' }, T0)
      const fakes = channels()
      fakes.email.failAlways({ kind: 'rejected', detail: 'bad address' })

      await deliverAlerts(deps(T0, fakes))
      const later = await deliverAlerts(deps(minutesAfter(5), fakes))

      expect(fakes.telegram.sent).toHaveLength(1)
      expect(later).toMatchObject({
        sent: 0,
        failed: 1,
        noChannelReached: false,
      })
    })

    test('the same holds for an acknowledged alert whose repeats have stopped', async () => {
      const alert = await raiseDirect({ kind: 'times_not_set' }, T0)
      const fakes = channels()
      fakes.email.failAlways({ kind: 'rejected', detail: 'bad address' })
      await deliverAlerts(deps(T0, fakes))
      await acknowledgeAlertByOwner(alert.id, {
        db,
        now: () => minutesAfter(1),
      })

      const later = await deliverAlerts(deps(minutesAfter(10), fakes))

      expect(fakes.telegram.sent).toHaveLength(1)
      expect(later).toMatchObject({
        sent: 0,
        failed: 1,
        noChannelReached: false,
      })
    })

    test('an alert no channel has ever reached still fails every run', async () => {
      await raiseDirect({ kind: 'sync_failing', source: 'pull' }, T0)
      const fakes = channels()
      fakes.telegram.failAlways({ kind: 'rejected', detail: 'x' })
      fakes.email.failAlways({ kind: 'rejected', detail: 'x' })

      await deliverAlerts(deps(T0, fakes))
      const later = await deliverAlerts(deps(minutesAfter(5), fakes))

      expect(later).toMatchObject({ sent: 0, noChannelReached: true })
    })

    test('a failed repeat of an alert already delivered is "no channel reached": repeats are the pager', async () => {
      await raiseDirect({ kind: 'times_not_set' }, T0)
      const fakes = channels()
      await deliverAlerts(deps(T0, fakes))
      fakes.telegram.failAlways({ kind: 'rejected', detail: 'x' })

      const repeat = await deliverAlerts(deps(minutesAfter(10), fakes))

      expect(repeat).toMatchObject({
        sent: 0,
        failed: 1,
        noChannelReached: true,
      })
    })

    test.each(['acknowledged', 'resolved'] as const)(
      'an alert %s during the run is not repeated',
      async (change) => {
        const first = await raiseDirect({ kind: 'times_not_set' }, T0)
        const second = await raiseDirect(
          { kind: 'code_unconfirmed', stay: fakeStayRef() },
          T0,
        )
        expect(second.repeats).toBe(1)
        const fakes = channels()
        await deliverAlerts(deps(T0, fakes))
        let changed = false
        const ids = [first.id, second.id]
        const telegram: Notifier = {
          channel: 'telegram',
          send: async (message: NotifyMessage) => {
            if (!changed) {
              changed = true
              const other = ids.find(
                (id) => !(message.idempotencyKey ?? '').startsWith(id),
              )
              const target: Alert = await alertById(other ?? '')
              if (change === 'acknowledged') {
                await acknowledgeAlert(db, target.id, minutesAfter(10))
              } else {
                await resolveAlertsByDedupeKey(
                  db,
                  target.dedupeKey,
                  minutesAfter(10),
                )
              }
            }
            return fakes.telegram.send(message)
          },
        }

        const result = await deliverAlerts(
          deps(minutesAfter(10), { telegram, email: fakes.email }),
        )

        expect(result).toMatchObject({ repeated: 1, repeatsStopped: 1 })
        expect(fakes.telegram.sent).toHaveLength(3)
      },
    )
  })

  test('a send that cannot be recorded is logged and the run goes on', async () => {
    const broken = await raiseDirect(
      { kind: 'job_stale', job: 'daily-checks', minutesSinceSuccess: 1500 },
      T0,
    )
    await raiseDirect(
      { kind: 'job_stale', job: 'pull-bookings', minutesSinceSuccess: 1500 },
      T0,
    )
    const fake = createFakeNotifier('email')
    const email: Notifier = {
      channel: 'email',
      send: async (message) => {
        if ((message.idempotencyKey ?? '').startsWith(broken.id)) {
          // The row becomes unreadable, so recording the delivery throws.
          await db.execute(
            sql`update alert set subject_id = 'free text' where id = ${broken.id}`,
          )
        }
        return fake.send(message)
      },
    }

    const logs = await captureLogs(async () => {
      const result = await deliverAlerts(deps(T0, { email }))
      expect(result).toMatchObject({ sent: 2 })
    })

    expect(fake.sent).toHaveLength(2)
    expect(logs).toContain('"event":"alert_delivery_not_recorded"')
    expect(logs).toContain(`"alertId":"${broken.id}"`)
  })

  describe('channels that are not configured', () => {
    test('each missing channel is logged once per run', async () => {
      await raiseDirect({ kind: 'times_not_set' }, T0)
      await raiseDirect(
        { kind: 'held_code', stay: fakeStayRef(), overlapsAnotherStay: true },
        T0,
      )
      const email = createFakeNotifier('email')

      const logs = await captureLogs(async () => {
        const result = await deliverAlerts(deps(T0, { email }))
        expect(result).toMatchObject({
          notConfigured: 2,
          noChannelConfigured: false,
        })
      })

      const lines = logs
        .split('\n')
        .filter((l) => l.includes('"event":"alert_channel_not_configured"'))
      expect(lines).toHaveLength(1)
      expect(lines[0]).toContain('"channel":"telegram"')
    })

    test('no channel at all while alerts are due is in the result', async () => {
      const none = await deliverAlerts(deps(T0, {}))
      expect(none.noChannelConfigured).toBe(false)

      await raiseDirect(
        { kind: 'job_stale', job: 'daily-checks', minutesSinceSuccess: 1500 },
        T0,
      )
      const due = await deliverAlerts(deps(T0, {}))

      expect(due).toMatchObject({ sent: 0, noChannelConfigured: true })
    })

    test('the no-channel error line names the sends and carries no message field', async () => {
      await raiseDirect(
        { kind: 'job_stale', job: 'daily-checks', minutesSinceSuccess: 1500 },
        T0,
      )

      const logs = await captureLogs(async () => {
        await deliverAlerts(deps(T0, {}))
      })

      const line = logs
        .split('\n')
        .find((l) => l.includes('"event":"alerts_no_channel_configured"'))
      expect(line).toBeDefined()
      expect(JSON.parse(line ?? '{}')).toMatchObject({
        level: 'error',
        sends: 1,
      })
      expect(line).not.toContain('"message"')
    })
  })
})
