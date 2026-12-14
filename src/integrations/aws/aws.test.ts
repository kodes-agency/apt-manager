import { describe, expect, test } from 'vitest'
import { createSesNotifier, putJobHeartbeat } from './index'

const keys = {
  region: 'eu-west-3',
  accessKeyId: 'fixture-id',
  secretAccessKey: 'fixture-secret',
}
const email = { ...keys, from: 'alerts@example.test', to: 'owner@example.test' }
const message = {
  title: 'Вход\r\nneeded',
  urgency: 'urgent' as const,
  text: 'Review the booking.',
  adminUrl: 'https://admin.example.test/admin/alerts',
  idempotencyKey: 'local-only',
}

function fixture(reply: () => Response) {
  const calls: Request[] = []
  const fetchImpl: typeof fetch = (url, init) => {
    calls.push(new Request(url, init))
    return Promise.resolve(reply())
  }
  return { calls, fetchImpl }
}

describe('SES owner email', () => {
  test('signs the exact plain-text body and refuses redirects', async () => {
    const f = fixture(() => Response.json({ MessageId: 'accepted' }))
    expect(
      await createSesNotifier({ ...email, fetchImpl: f.fetchImpl }).send(
        message,
      ),
    ).toEqual({ ok: true, value: undefined })
    expect(f.calls).toHaveLength(1)
    const req = f.calls[0]
    expect(req.redirect).toBe('error')
    expect(req.headers.get('authorization')).toContain(
      '/eu-west-3/ses/aws4_request',
    )
    expect(req.headers.get('x-amz-date')).toBeTruthy()
    expect(req.headers.get('idempotency-key')).toBeNull()
    expect(await req.json()).toEqual({
      FromEmailAddress: email.from,
      Destination: { ToAddresses: [email.to] },
      Content: {
        Simple: {
          Subject: { Data: 'Вход needed', Charset: 'UTF-8' },
          Body: {
            Text: {
              Data: message.text + '\n\n' + message.adminUrl,
              Charset: 'UTF-8',
            },
          },
        },
      },
    })
  })
  test('never duplicates the dashboard link or retries a failed POST even with an internal idempotency key', async () => {
    const f = fixture(() => new Response(keys.secretAccessKey, { status: 503 }))
    const result = await createSesNotifier({
      ...email,
      fetchImpl: f.fetchImpl,
    }).send({ ...message, text: message.adminUrl })
    expect(result.ok).toBe(false)
    expect(JSON.stringify(result)).not.toContain(keys.secretAccessKey)
    expect(f.calls).toHaveLength(1)
    expect((await f.calls[0].text()).split(message.adminUrl)).toHaveLength(2)
  })
  test.each(['{}', '{"MessageId":""}', 'not JSON'])(
    'refuses an ambiguous reply %s',
    async (payload) => {
      const f = fixture(() => new Response(payload))
      const result = await createSesNotifier({
        ...email,
        fetchImpl: f.fetchImpl,
      }).send(message)
      expect(result).toMatchObject({ ok: false, error: { kind: 'unknown' } })
      expect(f.calls).toHaveLength(1)
    },
  )
  test('a signing failure is a redacted error, never a network request', async () => {
    const f = fixture(() => Response.json({ MessageId: 'unused' }))
    const result = await createSesNotifier({
      ...email,
      secretAccessKey: '',
      fetchImpl: f.fetchImpl,
    }).send(message)
    expect(result.ok).toBe(false)
    expect(f.calls).toHaveLength(0)
  })
})

describe('CloudWatch job heartbeat', () => {
  test('publishes one count without identifiers and accepts a successful XML response', async () => {
    const f = fixture(() => new Response('<PutMetricDataResponse/>'))
    expect(await putJobHeartbeat({ ...keys, fetchImpl: f.fetchImpl })).toEqual({
      ok: true,
      value: undefined,
    })
    expect(f.calls).toHaveLength(1)
    const r = f.calls[0]
    expect(r.url).toBe('https://monitoring.eu-west-3.amazonaws.com/')
    expect(r.redirect).toBe('error')
    expect(r.headers.get('authorization')).toContain(
      '/eu-west-3/monitoring/aws4_request',
    )
    expect(Object.fromEntries(new URLSearchParams(await r.text()))).toEqual({
      Action: 'PutMetricData',
      Version: '2010-08-01',
      Namespace: 'CheckInFYI/Production',
      'MetricData.member.1.MetricName': 'FiveMinuteJobSuccess',
      'MetricData.member.1.Value': '1',
      'MetricData.member.1.Unit': 'Count',
    })
  })
  test('does not echo an error or retry', async () => {
    const f = fixture(() => new Response(keys.secretAccessKey, { status: 403 }))
    const result = await putJobHeartbeat({ ...keys, fetchImpl: f.fetchImpl })
    expect(result.ok).toBe(false)
    expect(JSON.stringify(result)).not.toContain(keys.secretAccessKey)
    expect(f.calls).toHaveLength(1)
  })
})
