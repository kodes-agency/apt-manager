import { describe, expect, test, vi } from 'vitest'
import { MAX_WEBHOOK_BYTES } from './parse-webhook'
import { createBeds24WebhookRecorder } from './record-webhook'
import { WEBHOOK_SECRET_HEADER } from './webhook'

const SECRET = 'c'.repeat(64)
const URL_ = 'https://app.example/webhooks/beds24'
const headersFor = (secret: string | null): Record<string, string> =>
  secret === null ? {} : { [WEBHOOK_SECRET_HEADER]: secret }
const post = (body: BodyInit, secret: string | null = SECRET) =>
  new Request(URL_, {
    method: 'POST',
    headers: headersFor(secret),
    body,
    duplex: 'half',
  } as RequestInit)
const BOOKING = JSON.stringify({
  booking: { id: 1, status: 'new', modifiedTime: '2026-12-07T10:00:00Z' },
})

/** A body that never ends (a chunked upload that keeps going), counting the bytes read from it. */
function endlessBody(): {
  readonly body: ReadableStream<Uint8Array>
  readonly bytesRead: () => number
} {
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

function quietly<T>(run: () => Promise<T>): Promise<T> {
  const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true)
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true)
  return run().finally(() => {
    stdout.mockRestore()
    stderr.mockRestore()
  })
}

describe('the phase-0 webhook recorder', () => {
  test('a request without the right secret is not copied, so its body is never read', () => {
    const recorder = createBeds24WebhookRecorder({
      secret: SECRET,
      save: vi.fn(),
    })
    for (const secret of [null, 'wrong']) {
      const request = post(BOOKING, secret)
      const clone = vi.spyOn(request, 'clone')
      expect(recorder.copyIfAuthorized(request)).toBeNull()
      expect(clone).not.toHaveBeenCalled()
      expect(request.bodyUsed).toBe(false)
    }
  })

  test('a booking webhook with the secret is saved as a summary', async () => {
    const save = vi.fn().mockResolvedValue(undefined)
    const recorder = createBeds24WebhookRecorder({ secret: SECRET, save })
    const copy = recorder.copyIfAuthorized(post(BOOKING))
    if (copy === null) throw new Error('not copied')

    await recorder.record(copy)

    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        bookingId: 1,
        status: 'new',
        modifiedTime: '2026-12-07T10:00:00Z',
      }),
    )
  })

  test('a body that is not JSON is not saved', async () => {
    const save = vi.fn()
    const recorder = createBeds24WebhookRecorder({ secret: SECRET, save })
    const copy = recorder.copyIfAuthorized(post('{not json'))
    if (copy === null) throw new Error('not copied')

    await quietly(() => recorder.record(copy))

    expect(save).not.toHaveBeenCalled()
  })

  test('an endless body is read only up to the size cap, and nothing is saved', async () => {
    const save = vi.fn()
    const recorder = createBeds24WebhookRecorder({ secret: SECRET, save })
    const { body, bytesRead } = endlessBody()
    const copy = recorder.copyIfAuthorized(post(body))
    if (copy === null) throw new Error('not copied')

    await quietly(() => recorder.record(copy))

    expect(save).not.toHaveBeenCalled()
    expect(bytesRead()).toBeLessThan(MAX_WEBHOOK_BYTES * 2)
  })

  test('a failed save is logged without details and never thrown', async () => {
    const save = vi.fn().mockRejectedValue(new Error('database down'))
    const recorder = createBeds24WebhookRecorder({ secret: SECRET, save })
    const copy = recorder.copyIfAuthorized(post(BOOKING))
    if (copy === null) throw new Error('not copied')

    await expect(quietly(() => recorder.record(copy))).resolves.toBeUndefined()
  })
})
