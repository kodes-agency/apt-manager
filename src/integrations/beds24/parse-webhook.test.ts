import { describe, expect, test, vi } from 'vitest'
import {
  cancelledWebhookWithoutInfoItems,
  confirmedWebhook,
  noInfoItemsWebhook,
} from '../../../test/fixtures/beds24/webhook'
import { malformed } from '../../../test/fixtures/beds24/bookings'
import {
  MAX_WEBHOOK_BYTES,
  WEBHOOK_READ_TIMEOUT_MS,
  parseBeds24Webhook,
} from './parse-webhook'
import { WEBHOOK_SECRET_HEADER } from './webhook'

const SECRET = 's'.repeat(64)

function webhook(
  body: unknown,
  headers: Record<string, string> = { [WEBHOOK_SECRET_HEADER]: SECRET },
): Request {
  return new Request('https://apt.example.test/webhooks/beds24', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

describe('parseBeds24Webhook', () => {
  test('a confirmed booking with its top-level info items', async () => {
    const result = await parseBeds24Webhook(webhook(confirmedWebhook), SECRET)
    expect(result).toMatchObject({
      ok: true,
      value: {
        bookingId: 81000001,
        status: 'confirmed',
        leadName: 'Ivana Petrova',
        guestLinkItem: { id: 5502, text: confirmedWebhook.infoItems[1].text },
      },
    })
  })

  test('an empty info item list means Beds24 has no GUESTLINK item (null)', async () => {
    const result = await parseBeds24Webhook(webhook(noInfoItemsWebhook), SECRET)
    expect(result.ok && result.value.guestLinkItem).toBeNull()
  })

  test('a body without info items leaves the GUESTLINK item unknown (undefined)', async () => {
    const result = await parseBeds24Webhook(
      webhook(cancelledWebhookWithoutInfoItems),
      SECRET,
    )
    expect(result.ok).toBe(true)
    expect(result.ok && result.value.guestLinkItem).toBeUndefined()
    expect(result.ok && result.value.status).toBe('cancelled')
  })

  test('info items inside the booking are used when the top level has none', async () => {
    const body = {
      booking: {
        ...cancelledWebhookWithoutInfoItems.booking,
        infoItems: [{ id: 9, code: 'GUESTLINK', text: 'https://a.test/x' }],
      },
    }
    const result = await parseBeds24Webhook(webhook(body), SECRET)
    expect(result.ok && result.value.guestLinkItem).toEqual({
      id: 9,
      text: 'https://a.test/x',
    })
  })

  test.each([
    ['no header', {}],
    ['a wrong secret', { [WEBHOOK_SECRET_HEADER]: 'x'.repeat(64) }],
    ['an empty header', { [WEBHOOK_SECRET_HEADER]: '' }],
  ])('%s is unauthorized, before the body is read', async (_l, headers) => {
    const request = webhook(confirmedWebhook, headers)
    const text = vi.spyOn(request, 'text')
    const json = vi.spyOn(request, 'json')
    expect(await parseBeds24Webhook(request, SECRET)).toMatchObject({
      ok: false,
      error: { kind: 'unauthorized' },
    })
    expect(text).not.toHaveBeenCalled()
    expect(json).not.toHaveBeenCalled()
  })

  test('an unset secret refuses every request', async () => {
    const request = webhook(confirmedWebhook, { [WEBHOOK_SECRET_HEADER]: '' })
    expect(await parseBeds24Webhook(request, '')).toMatchObject({
      ok: false,
      error: { kind: 'unauthorized' },
    })
  })

  test.each([
    ['not JSON', 'not json'],
    ['no booking', { timeStamp: 'x' }],
    ['a booking that is not an object', { booking: [1] }],
    ['a malformed booking', { booking: malformed }],
    ['a JSON array', [confirmedWebhook]],
  ])(
    '%s is an invalid body without vendor or guest values',
    async (_l, body) => {
      const result = await parseBeds24Webhook(webhook(body), SECRET)
      expect(result).toMatchObject({
        ok: false,
        error: { kind: 'invalid_body' },
      })
      expect(JSON.stringify(result)).not.toContain('Secret')
    },
  )

  test('a body over the size limit is refused without parsing it', async () => {
    const big = 'x'.repeat(MAX_WEBHOOK_BYTES + 1)
    const result = await parseBeds24Webhook(webhook(big), SECRET)
    expect(result).toMatchObject({ ok: false, error: { kind: 'invalid_body' } })
  })

  test('a declared content-length over the limit is refused before reading', async () => {
    const request = webhook(confirmedWebhook, {
      [WEBHOOK_SECRET_HEADER]: SECRET,
      'content-length': String(MAX_WEBHOOK_BYTES + 1),
    })
    const text = vi.spyOn(request, 'text')
    const result = await parseBeds24Webhook(request, SECRET)
    expect(result).toMatchObject({ ok: false, error: { kind: 'invalid_body' } })
    expect(text).not.toHaveBeenCalled()
  })

  test('a body stream that fails part-way is an invalid body, never a throw', async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"booking":'))
        controller.error(new Error('ECONNRESET'))
      },
    })
    const request = new Request('https://apt.example.test/webhooks/beds24', {
      method: 'POST',
      headers: { [WEBHOOK_SECRET_HEADER]: SECRET },
      body,
      duplex: 'half',
    } as RequestInit)
    const result = await parseBeds24Webhook(request, SECRET)
    expect(result).toMatchObject({ ok: false, error: { kind: 'invalid_body' } })
    expect(JSON.stringify(result)).not.toContain('ECONNRESET')
  })

  test('a body that was already read is an invalid body, never a throw', async () => {
    const request = webhook(confirmedWebhook)
    await request.text()
    expect(await parseBeds24Webhook(request, SECRET)).toMatchObject({
      ok: false,
      error: { kind: 'invalid_body' },
    })
  })

  test('a chunked body without content-length stops being read at the limit', async () => {
    const chunk = new TextEncoder().encode('x'.repeat(64 * 1024))
    let pulled = 0
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1
        if (pulled > 1_000) controller.close()
        else controller.enqueue(chunk)
      },
    })
    const request = new Request('https://apt.example.test/webhooks/beds24', {
      method: 'POST',
      headers: { [WEBHOOK_SECRET_HEADER]: SECRET },
      body,
      duplex: 'half',
    } as RequestInit)
    const result = await parseBeds24Webhook(request, SECRET)
    expect(result).toMatchObject({
      ok: false,
      error: { kind: 'invalid_body', detail: 'Webhook body too large' },
    })
    expect(pulled * chunk.byteLength).toBeLessThan(MAX_WEBHOOK_BYTES * 2)
  })

  describe('a body that is slow or never ends', () => {
    const stalledRequest = (
      sent: string,
    ): { request: Request; cancelled: () => boolean } => {
      let cancelled = false
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(sent))
          // Never closes and never sends more: a sender that holds the request open.
        },
        cancel() {
          cancelled = true
        },
      })
      const request = new Request('https://apt.example.test/webhooks/beds24', {
        method: 'POST',
        headers: { [WEBHOOK_SECRET_HEADER]: SECRET },
        body,
        duplex: 'half',
      } as RequestInit)
      return { request, cancelled: () => cancelled }
    }

    test('gives up at the deadline and lets go of the stream', async () => {
      vi.useFakeTimers()
      try {
        const { request, cancelled } = stalledRequest('{"booking":')
        const pending = parseBeds24Webhook(request, SECRET)
        await vi.advanceTimersByTimeAsync(WEBHOOK_READ_TIMEOUT_MS - 1)
        expect(cancelled()).toBe(false)
        await vi.advanceTimersByTimeAsync(1)
        expect(await pending).toMatchObject({
          ok: false,
          error: { kind: 'invalid_body', detail: 'Webhook body took too long' },
        })
        expect(cancelled()).toBe(true)
      } finally {
        vi.useRealTimers()
      }
    })

    test('a body that arrives in time is read as before and leaves no timer behind', async () => {
      vi.useFakeTimers()
      try {
        const result = await parseBeds24Webhook(
          webhook(confirmedWebhook),
          SECRET,
        )
        expect(result.ok).toBe(true)
        expect(vi.getTimerCount()).toBe(0)
      } finally {
        vi.useRealTimers()
      }
    })

    test('the deadline is seconds, not minutes', () => {
      expect(WEBHOOK_READ_TIMEOUT_MS).toBe(10_000)
    })
  })

  test('the limit is a sane 256 KB, far above a real booking webhook', () => {
    expect(MAX_WEBHOOK_BYTES).toBe(256 * 1024)
    expect(JSON.stringify(confirmedWebhook).length).toBeLessThan(
      MAX_WEBHOOK_BYTES / 8,
    )
  })
})
