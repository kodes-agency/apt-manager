// The Beds24 V2 booking webhook as a BookingSnapshot (BookingSource.parseWebhook). The secret header is checked first
// (constant time, `isAuthorized`), before the body is read. The body is `{ timeStamp, booking{...}, infoItems[], ... }`;
// info items normally sit at the top level. A body without any info item list leaves `guestLinkItem` undefined
// (unknown), an empty list makes it null (decision 112).
import { z } from 'zod'
import type { BookingSnapshot, WebhookError } from '#/modules/stays'
import { logInfo } from '#/platform/log'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { snapshotFromBeds24 } from './booking-json'
import { WEBHOOK_SECRET_HEADER, isAuthorized } from './webhook'

/** A booking webhook is a few KB; this is far above that and far below anything worth holding in memory. */
export const MAX_WEBHOOK_BYTES = 256 * 1024

/**
 * The most time a body may take to arrive, all of it together. A real webhook is a few KB and arrives at once; a
 * sender that holds the request open (a stalled proxy, or someone with the secret) must not keep the request and its
 * buffers for as long as the server's own request timeout, which is minutes.
 */
export const WEBHOOK_READ_TIMEOUT_MS = 10_000

const webhookError = (
  kind: WebhookError['kind'],
  detail: string,
): WebhookError => Object.freeze({ kind, detail })

const INVALID_BODY = webhookError(
  'invalid_body',
  'Not a Beds24 booking webhook',
)

const envelopeSchema = z.looseObject({
  booking: z.looseObject({}),
  infoItems: z.unknown().optional(),
})

const TOO_LARGE = webhookError('invalid_body', 'Webhook body too large')
const TOO_SLOW = webhookError('invalid_body', 'Webhook body took too long')
const TIMED_OUT = Symbol('timed out')

/**
 * The body as text, read chunk by chunk and abandoned at the size limit or the time limit. A stream that fails is an
 * error, not a throw.
 */
async function readText(
  request: Request,
): Promise<Result<string, WebhookError>> {
  const declared = Number(request.headers.get('content-length') ?? '0')
  if (declared > MAX_WEBHOOK_BYTES) return err(TOO_LARGE)
  if (request.body === null) return ok('')
  const chunks: Array<Uint8Array> = []
  let total = 0
  // One deadline for the whole body, not one per chunk, so a trickle of bytes cannot stretch it.
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), WEBHOOK_READ_TIMEOUT_MS)
  })
  try {
    const reader = request.body.getReader()
    for (;;) {
      const next = await Promise.race([reader.read(), deadline])
      if (next === TIMED_OUT) {
        void reader.cancel().catch(() => undefined)
        return err(TOO_SLOW)
      }
      const { done, value } = next
      if (done) break
      total += value.byteLength
      if (total > MAX_WEBHOOK_BYTES) {
        // Not awaited: on a copy (Request.clone tees the body) the cancel settles only once the other half is
        // cancelled too, which may never happen, and waiting would hang the answer.
        void reader.cancel().catch(() => undefined)
        return err(TOO_LARGE)
      }
      chunks.push(value)
    }
  } catch {
    return err(INVALID_BODY)
  } finally {
    clearTimeout(timer)
  }
  return ok(Buffer.concat(chunks).toString('utf8'))
}

/** The body as JSON, read up to MAX_WEBHOOK_BYTES (also used by the phase-0 recorder on its copy). */
export async function readWebhookJson(
  request: Request,
): Promise<Result<unknown, WebhookError>> {
  const text = await readText(request)
  if (!text.ok) return text
  try {
    return ok(JSON.parse(text.value) as unknown)
  } catch {
    return err(INVALID_BODY)
  }
}

// The route reads the authoritative booking back from Beds24. Changes to unrelated
// webhook fields must not delay a same-day arrival until the scheduled pull.
export async function parseBookingSignal(
  request: Request,
  secret: string,
): Promise<Result<{ bookingId: number }, WebhookError>> {
  if (!isAuthorized(request.headers.get(WEBHOOK_SECRET_HEADER), secret))
    return err(webhookError('unauthorized', 'Missing or wrong webhook secret'))
  const body = await readWebhookJson(request)
  if (!body.ok) return body
  const parsed = z
    .object({ booking: z.object({ id: z.number().int().positive() }) })
    .safeParse(body.value)
  return parsed.success
    ? ok({ bookingId: parsed.data.booking.id })
    : err(INVALID_BODY)
}

export async function parseBeds24Webhook(
  request: Request,
  secret: string,
): Promise<Result<BookingSnapshot, WebhookError>> {
  if (!isAuthorized(request.headers.get(WEBHOOK_SECRET_HEADER), secret)) {
    return err(webhookError('unauthorized', 'Missing or wrong webhook secret'))
  }
  const body = await readWebhookJson(request)
  if (!body.ok) return body
  const envelope = envelopeSchema.safeParse(body.value)
  if (!envelope.success) return err(INVALID_BODY)
  const { booking, infoItems } = envelope.data
  const merged = infoItems === undefined ? booking : { ...booking, infoItems }
  const snapshot = snapshotFromBeds24(merged, { infoItemsRequested: false })
  if (!snapshot.ok) {
    logInfo('beds24_webhook_invalid', {
      bookingId: snapshot.error.bookingId ?? 0,
      fields: snapshot.error.fields.join('; '),
    })
    return err(INVALID_BODY)
  }
  return ok(snapshot.value)
}
