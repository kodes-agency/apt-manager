// The webhook's phase-0 recorder around the real Beds24 parser and recorder, with no database: a refused or oversize
// body never reaches the settings read, the apply or the database.
import { describe, expect, test, vi } from 'vitest'
import {
  WEBHOOK_SECRET_HEADER,
  createBeds24WebhookRecorder,
  parseBookingSignal,
} from '#/integrations/beds24'
import { receiveBeds24Webhook } from './receive-beds24-webhook'
import type { AppServices } from './services'

const SECRET = 's'.repeat(40)
const CAP_BYTES = 256 * 1024

/** A body that never ends (a chunked upload that keeps going), counting the bytes taken from it. */
function endlessBody() {
  let bytes = 0
  const chunk = new Uint8Array(16 * 1024).fill(0x20)
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        bytes += chunk.byteLength
        controller.enqueue(chunk)
      },
    },
    // Nothing is pulled until someone reads.
    { highWaterMark: 0 },
  )
  return { body, bytesRead: () => bytes }
}

const post = (body: BodyInit, headers: Record<string, string>) =>
  new Request('https://app.example/webhooks/beds24', {
    method: 'POST',
    headers,
    body,
    duplex: 'half',
  } as RequestInit)

function setUp() {
  const save = vi.fn(() => Promise.resolve())
  const db = new Proxy(
    {},
    {
      get: () => {
        throw new Error('the database was used')
      },
    },
  )
  const services = {
    db,
    webhookParser: {
      parseWebhook: (request: Request) => parseBookingSignal(request, SECRET),
    },
    webhookRecorder: createBeds24WebhookRecorder({ secret: SECRET, save }),
    bookingSource: null,
  } as unknown as AppServices
  return { services, save }
}

function quietly<T>(run: () => Promise<T>): Promise<T> {
  const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true)
  return run().finally(() => stdout.mockRestore())
}

describe('receiveBeds24Webhook and the phase-0 recorder', () => {
  test('an oversize body without the secret is refused unread and never copied', async () => {
    const { services, save } = setUp()
    const { body, bytesRead } = endlessBody()
    const request = post(body, {})
    const clone = vi.spyOn(request, 'clone')

    const result = await quietly(() => receiveBeds24Webhook(request, services))

    expect(result).toEqual({ kind: 'unauthorized' })
    expect(clone).not.toHaveBeenCalled()
    expect(bytesRead()).toBe(0)
    expect(save).not.toHaveBeenCalled()
  })

  test('an oversize body with a wrong secret is refused unread too', async () => {
    const { services, save } = setUp()
    const request = post('x'.repeat(CAP_BYTES * 2), {
      [WEBHOOK_SECRET_HEADER]: 'wrong',
    })

    const result = await quietly(() => receiveBeds24Webhook(request, services))

    expect(result).toEqual({ kind: 'unauthorized' })
    expect(request.bodyUsed).toBe(false)
    expect(save).not.toHaveBeenCalled()
  })

  test('with the secret, an endless body is abandoned at the cap by both the parser and the recorder', async () => {
    const { services, save } = setUp()
    const { body, bytesRead } = endlessBody()

    const result = await quietly(() =>
      receiveBeds24Webhook(
        post(body, { [WEBHOOK_SECRET_HEADER]: SECRET }),
        services,
      ),
    )

    expect(result).toEqual({ kind: 'invalid_body' })
    expect(save).not.toHaveBeenCalled()
    expect(bytesRead()).toBeLessThan(CAP_BYTES * 2)
  })
})
