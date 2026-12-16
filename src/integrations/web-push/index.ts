// Use the Web Push implementation for RFC 8291 encryption and VAPID signing only. The HTTP
// boundary enforces the destination list, a hard deadline and no redirects. Never log the URL.
import { generateRequestDetails, generateVAPIDKeys } from 'web-push'
import { allowedEndpoint } from '#/modules/owner-push'
import { logInfo } from '#/platform/log'
import type { OwnerPush, PushRequest, PushResult } from '#/modules/owner-push'

async function send(
  req: PushRequest,
  request: typeof fetch,
): Promise<PushResult> {
  if (!allowedEndpoint(req.subscription.endpoint)) return 'gone'
  try {
    const signed = generateRequestDetails(
      req.subscription,
      JSON.stringify(req.message),
      {
        TTL: req.message.kind === 'test' ? 60 : 900,
        urgency:
          req.message.urgent || req.message.kind === 'test' ? 'high' : 'normal',
        contentEncoding: 'aes128gcm',
        vapidDetails: { subject: req.origin, ...req.keys },
      },
    )
    if (signed.endpoint !== req.subscription.endpoint) return 'retry'
    const response = await request(signed.endpoint, {
      method: 'POST',
      headers: signed.headers,
      body: new Uint8Array(signed.body),
      redirect: 'error',
      signal: AbortSignal.timeout(4500),
    })
    // Headers settle delivery. A failing or stalled cleanup cannot undo acceptance
    // or resurrect a gone endpoint. Do not send the stream error to the logs.
    void response.body?.cancel().catch(() => {
      logInfo('owner_push_cleanup_failed', { status: response.status })
    })
    if (response.ok) return 'sent'
    return response.status === 404 || response.status === 410 ? 'gone' : 'retry'
  } catch {
    // A provider error may itself contain the complete subscription URL. Retry next run.
    return 'retry'
  }
}

export function createOwnerPush(request: typeof fetch = fetch): OwnerPush {
  return { generateKeys: generateVAPIDKeys, send: (req) => send(req, request) }
}
