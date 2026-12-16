import { createECDH, randomBytes } from 'node:crypto'
import type { OwnerPush, PushRequest, PushResult } from '#/modules/owner-push'

function keys() {
  const ec = createECDH('prime256v1')
  const publicKey = ec.generateKeys().toString('base64url')
  const privateKey = ec.getPrivateKey().toString('hex').padStart(64, '0')
  return {
    publicKey,
    privateKey: Buffer.from(privateKey, 'hex').toString('base64url'),
  }
}
const browserKeys = {
  p256dh: keys().publicKey,
  auth: randomBytes(16).toString('base64url'),
}
export function pushSubscription(endpoint: string) {
  return { endpoint, keys: browserKeys }
}

/** Accept only signed synthetic Web Push in the end-to-end server. No network fallback. */
export const fakePushTransport: typeof fetch = async (input, init) => {
  const request = new Request(input, init)
  if (
    !/^https:\/\/web\.push\.apple\.com\/synthetic(?:-[a-z0-9]+)*$/.test(
      request.url,
    ) ||
    request.method !== 'POST' ||
    request.redirect !== 'error' ||
    request.headers.get('content-encoding') !== 'aes128gcm' ||
    !request.headers.get('authorization')?.startsWith('vapid ') ||
    (await request.arrayBuffer()).byteLength < 100
  )
    throw Error('External requests are blocked in end-to-end tests')
  return new Response(null, { status: 201 })
}

export function fakeOwnerPush() {
  const calls: PushRequest[] = []
  const next: PushResult[] = []
  const adapter: OwnerPush = {
    generateKeys: keys,
    send: async (req) => {
      calls.push(req)
      return next.shift() ?? 'sent'
    },
  }
  return { ...adapter, calls, next }
}
