import { describe, expect, test } from 'vitest'
import {
  fakeOwnerPush,
  fakePushTransport,
  pushSubscription,
} from '#/integrations/fakes/owner-push'
import { createOwnerPush } from '#/integrations/web-push'
import type { PushRequest, PushResult } from '#/modules/owner-push'

const origin = 'https://admin.example.test'
const endpoint = 'https://web.push.apple.com/synthetic'
function input(): PushRequest {
  return {
    origin,
    subscription: pushSubscription(endpoint),
    keys: fakeOwnerPush().generateKeys(),
    message: { kind: 'test', count: 0, badge: 1, urgent: false },
  }
}
describe('web push', () => {
  test('the test transport refuses unrelated hosts, non-fixture subscriptions and unsigned requests', async () => {
    for (const url of [
      'https://unrelated.example.test/',
      'https://web.push.apple.com/other',
      endpoint,
    ])
      await expect(fakePushTransport(url)).rejects.toThrow(
        'External requests are blocked',
      )
    const sender = createOwnerPush(fakePushTransport)
    expect(await sender.send(input())).toBe('sent')
    expect(
      await sender.send({
        ...input(),
        subscription: pushSubscription('https://web.push.apple.com/other'),
      }),
    ).toBe('retry')
  })
  test.each([
    [201, 'sent'],
    [404, 'gone'],
    [410, 'gone'],
    [403, 'retry'],
    [429, 'retry'],
    [503, 'retry'],
  ] as const)(
    'handles HTTP %i with the same result as the fake',
    async (status, result: PushResult) => {
      const fake = fakeOwnerPush()
      fake.next.push(result)
      const req = input()
      const sent: Request[] = []
      const real = createOwnerPush(async (url, init) => {
        sent.push(new Request(url, init))
        return new Response(null, { status })
      })
      expect(await real.send(req)).toBe(await fake.send(req))
      expect(sent).toHaveLength(1)
      const call = sent[0]
      expect(call.redirect).toBe('error')
      expect(call.headers.get('authorization')).toMatch(/^vapid /)
      expect(call.headers.get('content-encoding')).toBe('aes128gcm')
      expect(call.headers.get('ttl')).toBe('60')
      expect(await call.text()).not.toContain('"kind"')
    },
  )
  test.each([
    [201, 'sent'],
    [410, 'gone'],
    [503, 'retry'],
  ] as const)(
    'a broken response stream cannot change the HTTP %i result',
    async (status, expected) => {
      const push = createOwnerPush(
        async () =>
          new Response(
            new ReadableStream({
              start(controller) {
                controller.error(Error('simulated stream failure'))
              },
            }),
            { status },
          ),
      )
      expect(await push.send(input())).toBe(expected)
    },
  )

  test('a disallowed host never leaves the server', async () => {
    let attempts = 0
    const real = createOwnerPush(async () => {
      attempts++
      throw Error('offline')
    })
    expect(
      await real.send({
        ...input(),
        subscription: pushSubscription('https://other.example.test/a'),
      }),
    ).toBe('gone')
    expect(attempts).toBe(0)
    expect(await real.send(input())).toBe('retry')
    expect(attempts).toBe(1)
  })
})
