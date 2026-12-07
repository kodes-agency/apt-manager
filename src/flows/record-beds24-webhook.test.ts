import { describe, expect, test, vi } from 'vitest'
import { WEBHOOK_SECRET_HEADER } from '#/integrations/beds24/webhook'
import { recordBeds24Webhook } from './record-beds24-webhook'

const SECRET = 'c'.repeat(64)
const post = (body: string, secret: string | null = SECRET) =>
  new Request('https://app.example/webhooks/beds24', {
    method: 'POST',
    headers: secret === null ? {} : { [WEBHOOK_SECRET_HEADER]: secret },
    body,
  })
const BOOKING = JSON.stringify({
  booking: { id: 1, status: 'new', modifiedTime: '2026-12-07T10:00:00Z' },
})

describe('recordBeds24Webhook', () => {
  test('a request without the right secret is refused and nothing is saved', async () => {
    const save = vi.fn()
    expect(
      (await recordBeds24Webhook(post(BOOKING, null), { secret: SECRET, save }))
        .status,
    ).toBe(401)
    expect(
      (
        await recordBeds24Webhook(post(BOOKING, 'wrong'), {
          secret: SECRET,
          save,
        })
      ).status,
    ).toBe(401)
    expect(save).not.toHaveBeenCalled()
  })

  test('a body that is not JSON is a bad request', async () => {
    const save = vi.fn()
    expect(
      (await recordBeds24Webhook(post('{not json'), { secret: SECRET, save }))
        .status,
    ).toBe(400)
    expect(save).not.toHaveBeenCalled()
  })

  test('a booking webhook is saved as a summary and answered with 200', async () => {
    const save = vi.fn().mockResolvedValue(undefined)
    const response = await recordBeds24Webhook(post(BOOKING), {
      secret: SECRET,
      save,
    })
    expect(response.status).toBe(200)
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        bookingId: 1,
        status: 'new',
        modifiedTime: '2026-12-07T10:00:00Z',
      }),
    )
  })

  test('a failed save answers 500, so Beds24 retries', async () => {
    const save = vi.fn().mockRejectedValue(new Error('database down'))
    const response = await recordBeds24Webhook(post(BOOKING), {
      secret: SECRET,
      save,
    })
    expect(response.status).toBe(500)
    expect(await response.text()).not.toContain('database down')
  })
})
