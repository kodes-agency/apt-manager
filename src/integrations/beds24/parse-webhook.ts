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

/** The body as text, read chunk by chunk and abandoned at the limit. A stream that fails is an error, not a throw. */
async function readText(
  request: Request,
): Promise<Result<string, WebhookError>> {
  const declared = Number(request.headers.get('content-length') ?? '0')
  if (declared > MAX_WEBHOOK_BYTES) return err(TOO_LARGE)
  if (request.body === null) return ok('')
  const chunks: Array<Uint8Array> = []
  let total = 0
  try {
    const reader = request.body.getReader()
    for (;;) {
      const { done, value } = await reader.read()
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
