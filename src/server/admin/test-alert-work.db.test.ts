// "Send a test alert" as the settings page sees it, against a real Postgres with the fake notifiers.
import { afterAll, beforeEach, describe, expect, test } from 'vitest'
import { auditRows, db } from '#/flows/access-flows.test-support'
import { resetAlertTables } from '#/flows/alert-flows.test-support'
import { testServices } from '#/flows/scheduled/jobs.test-support'
import { createTestAlertGate } from '#/flows/send-test-alert'
import { sendTestAlertFromAdmin } from './test-alert-work'

const NOW = new Date('2027-02-20T12:00:00Z')

beforeEach(resetAlertTables)
afterAll(async () => {
  await resetAlertTables()
  await db.$client.end()
})

describe('sendTestAlertFromAdmin', () => {
  test('one line per channel: sent on Telegram, failed on email in plain words', async () => {
    const t = testServices(NOW)
    t.email.failNext({ kind: 'rejected', detail: 'vendor text' })

    const view = await sendTestAlertFromAdmin(t.services, createTestAlertGate())

    expect(view).toEqual({
      kind: 'done',
      channels: [
        {
          channel: 'telegram',
          label: 'Telegram',
          outcome: 'sent',
          reason: null,
        },
        {
          channel: 'email',
          label: 'Email',
          outcome: 'failed',
          reason: expect.stringContaining('refused the message'),
        },
      ],
    })
    expect(JSON.stringify(view)).not.toContain('vendor text')
    expect(t.telegram.sent).toHaveLength(1)
  })

  test('no channels configured: both not set up, still audited', async () => {
    const t = testServices(NOW, { notifiers: {} })

    const view = await sendTestAlertFromAdmin(t.services, createTestAlertGate())

    expect(view).toMatchObject({
      kind: 'done',
      channels: [{ outcome: 'not_set_up' }, { outcome: 'not_set_up' }],
    })
    expect(await auditRows()).toEqual([
      {
        action: 'test_alert_sent',
        details: { telegram: 'not_set_up', email: 'not_set_up' },
      },
    ])
  })

  test('a second test within 30 s sends nothing and says how long to wait', async () => {
    const gate = createTestAlertGate()
    const t = testServices(NOW)
    await sendTestAlertFromAdmin(t.services, gate)
    const soon = testServices(new Date(NOW.getTime() + 10_000))

    const view = await sendTestAlertFromAdmin(soon.services, gate)

    expect(view).toEqual({ kind: 'too_soon', waitSeconds: 20 })
    expect(soon.telegram.sent).toEqual([])
    expect(await auditRows()).toHaveLength(1)
  })
})
