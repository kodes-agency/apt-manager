// The owner's "Send a test alert" (go-live gate 6) against a real Postgres with the fake notifiers: one fixed message
// per configured channel, the result per channel, one `test_alert_sent` audit row, and at most one test per 30 s.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { createFakeNotifier } from '#/integrations/fakes/notifier'
import { auditRows, db } from './access-flows.test-support'
import { resetAlertTables } from './alert-flows.test-support'
import {
  TEST_ALERT_INTERVAL_MS,
  TEST_ALERT_MESSAGE,
  createTestAlertGate,
  sendTestAlert,
} from './send-test-alert'

const NOW = new Date('2027-01-08T10:00:00Z')

beforeEach(resetAlertTables)
afterAll(async () => {
  await resetAlertTables()
  await db.$client.end()
})

describe('sendTestAlert', () => {
  test('sends the fixed message on both channels and audits both outcomes', async () => {
    const telegram = createFakeNotifier('telegram')
    const email = createFakeNotifier('email')

    const result = await sendTestAlert({
      db,
      notifiers: { telegram, email },
    })

    expect(result).toEqual({
      telegram: { kind: 'sent' },
      email: { kind: 'sent' },
    })
    expect(telegram.sent).toEqual([TEST_ALERT_MESSAGE])
    expect(email.sent).toEqual([TEST_ALERT_MESSAGE])
    expect(await auditRows()).toEqual([
      {
        action: 'test_alert_sent',
        details: { telegram: 'sent', email: 'sent' },
      },
    ])
  })

  test('a failed channel reports its error kind only; a missing one is not set up', async () => {
    const email = createFakeNotifier('email')
    email.failNext({ kind: 'unauthorized', detail: 'bad key re_123 for a@b.c' })

    const result = await sendTestAlert({ db, notifiers: { email } })

    expect(result).toEqual({
      telegram: { kind: 'not_set_up' },
      email: { kind: 'failed', reason: 'unauthorized' },
    })
    expect(await auditRows()).toEqual([
      {
        action: 'test_alert_sent',
        details: { telegram: 'not_set_up', email: 'failed_unauthorized' },
      },
    ])
  })

  test('a channel that throws counts as failed (unknown); the other still sends', async () => {
    const telegram = createFakeNotifier('telegram')
    const email = {
      channel: 'email' as const,
      send: () => Promise.reject(new Error('socket hang up')),
    }

    const result = await sendTestAlert({
      db,
      notifiers: { telegram, email },
    })

    expect(result).toEqual({
      telegram: { kind: 'sent' },
      email: { kind: 'failed', reason: 'unknown' },
    })
  })

  test('the message holds no personal data and no link', () => {
    expect(TEST_ALERT_MESSAGE.adminUrl).toBeUndefined()
    expect(TEST_ALERT_MESSAGE.text).toMatch(/test/i)
    expect(TEST_ALERT_MESSAGE.urgency).toBe('normal')
  })
})

describe('the test alert gate', () => {
  test('one test per 30 s', () => {
    const gate = createTestAlertGate()
    const later = (ms: number) => new Date(NOW.getTime() + ms)

    expect(gate.tryStart(NOW)).toEqual({ ok: true })
    expect(gate.tryStart(later(1_000))).toEqual({
      ok: false,
      waitSeconds: 29,
    })
    expect(gate.tryStart(later(TEST_ALERT_INTERVAL_MS - 1))).toEqual({
      ok: false,
      waitSeconds: 1,
    })
    expect(gate.tryStart(later(TEST_ALERT_INTERVAL_MS))).toEqual({ ok: true })
  })
})
