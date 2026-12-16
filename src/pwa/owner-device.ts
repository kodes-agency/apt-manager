// The guest worker also has a registration at /. Never subscribe that worker or use its cache.
import { allowedEndpoint } from '#/modules/owner-push'
import type { DeviceSubscription, DeviceType } from '#/modules/owner-push'

export function installed() {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    Reflect.get(navigator, 'standalone') === true
  )
}
export function deviceType(): DeviceType {
  const ua = navigator.userAgent
  if (/iPhone|iPod/.test(ua)) return 'iPhone'
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1))
    return 'iPad'
  if (/Macintosh/.test(ua)) return 'Mac'
  if (/Android/.test(ua)) return 'Android'
  return 'Browser'
}
export function pushSupport() {
  const platform = deviceType()
  if ((platform === 'iPhone' || platform === 'iPad') && !installed())
    return 'install'
  if (
    !window.isSecureContext ||
    !('serviceWorker' in navigator) ||
    !('PushManager' in window) ||
    !('Notification' in window)
  )
    return 'unavailable'
  if (Notification.permission === 'denied') return 'blocked'
  return 'ready'
}

let registration: Promise<ServiceWorkerRegistration> | undefined

function waitForWorker(reg: ServiceWorkerRegistration) {
  if (reg.active) return Promise.resolve(reg)
  const worker = reg.installing ?? reg.waiting
  if (!worker) throw Error('owner_worker_missing')
  return new Promise<ServiceWorkerRegistration>((resolve, reject) => {
    const finish = () => {
      if (worker.state === 'activated' || worker.state === 'redundant') done()
    }
    const done = () => {
      window.clearTimeout(timer)
      worker.removeEventListener('statechange', finish)
      if (reg.active) resolve(reg)
      else reject(Error('owner_worker_unavailable'))
    }
    const timer = window.setTimeout(done, 12000)
    worker.addEventListener('statechange', finish)
    finish()
  })
}
export function ownerWorker() {
  registration ??= navigator.serviceWorker
    .register('/owner-sw.js', { scope: '/admin', updateViaCache: 'none' })
    .then(waitForWorker)
    .catch((error: unknown) => {
      registration = undefined
      throw error
    })
  return registration
}

function applicationKey(value: string) {
  const key = atob(
    value
      .replaceAll('-', '+')
      .replaceAll('_', '/')
      .padEnd(Math.ceil(value.length / 4) * 4, '='),
  )
  return Uint8Array.from(key, (c) => c.charCodeAt(0))
}
export function asDevice(
  subscription: PushSubscription,
): DeviceSubscription | null {
  if (!allowedEndpoint(subscription.endpoint)) return null
  const { endpoint, keys } = subscription.toJSON()
  if (endpoint !== subscription.endpoint || !keys?.auth || !keys.p256dh)
    return null
  return { endpoint, keys: { auth: keys.auth, p256dh: keys.p256dh } }
}

export class DeviceTimeout extends Error {}

/** A local push service can stop responding independently of the connection to
 * the server. Bound each native operation, never a chain that could still pair
 * a device or remove a server record after its caller timed out. */
export async function deviceOperation<T>(
  task: Promise<T>,
  ms = 6000,
): Promise<T> {
  let timer: number | undefined
  try {
    return await Promise.race([
      task,
      new Promise<never>((_, reject) => {
        timer = window.setTimeout(
          () => reject(new DeviceTimeout('device_timeout')),
          ms,
        )
      }),
    ])
  } finally {
    window.clearTimeout(timer)
  }
}

/** Called only under the cross-tab lock, after checking for an existing pairing. */
export async function connectPhone(
  reg: ServiceWorkerRegistration,
  current: PushSubscription | null,
  publicKey: string,
) {
  const key = applicationKey(publicKey)
  // An unpaired local subscription may have been rejected by the provider
  // or remotely removed. A new enrollment must use a fresh endpoint.
  if (current) await deviceOperation(current.unsubscribe())
  const fresh = await deviceOperation(
    reg.pushManager.subscribe({
      applicationServerKey: key,
      userVisibleOnly: true,
    }),
  )
  if (current && fresh.endpoint === current.endpoint)
    throw Error('expired_subscription')
  return fresh
}

async function detectLocalDevice() {
  const reg = await ownerWorker()
  // WebKit can wait indefinitely for the push service before the first permission grant.
  const subscription =
    Notification.permission === 'granted'
      ? await reg.pushManager.getSubscription()
      : null
  return { reg, subscription }
}

/** An unavailable local push service must not prevent removing another phone. */
export async function detectPhone() {
  const support = pushSupport()
  if (support !== 'ready') return { support, reg: null, subscription: null }
  const failed = {
    support: 'temporary' as const,
    reg: null,
    subscription: null,
  }
  try {
    const found = await deviceOperation(detectLocalDevice(), 4000)
    if (found.subscription && !allowedEndpoint(found.subscription.endpoint))
      return { support: 'unsupported' as const, reg: null, subscription: null }
    return { support, ...found }
  } catch {
    return failed
  }
}

/** Only fixed, same-origin click messages from the owner worker are relevant. */
export function onOwnerInbox(
  callback: (path: string) => void,
  authorize?: () => Promise<boolean>,
) {
  if (!('serviceWorker' in navigator)) return
  let listening = true
  const notified = (event: MessageEvent<unknown>) => {
    const data = event.data as { type?: string; path?: string } | null
    if (event.origin !== location.origin || typeof data?.path !== 'string')
      return
    if (data.type === 'owner-inbox') return callback(data.path)
    // Only the owner layout can attest to the current session. A tab can
    // outlive its cookies or move away while the server is answering.
    const port = event.ports.at(0)
    if (data.type !== 'owner-inbox-ready' || !port || !authorize) return
    void authorize()
      .catch(() => false)
      .then((allowed) => {
        const ready =
          allowed &&
          listening &&
          data.path === location.pathname &&
          !location.search &&
          !location.hash
        port.postMessage(ready ? 'authorized' : 'navigate')
        port.close()
      })
  }
  navigator.serviceWorker.addEventListener('message', notified)
  return () => {
    listening = false
    navigator.serviceWorker.removeEventListener('message', notified)
  }
}

export function canBadge() {
  return (
    'setAppBadge' in navigator &&
    'clearAppBadge' in navigator &&
    installed() &&
    pushSupport() === 'ready' &&
    Notification.permission === 'granted'
  )
}

/** Only a current server pairing may publish counts. A zero also clears a stale badge. */
export async function setOwnerBadge(total: number) {
  if (!canBadge()) return
  if (total > 0) await navigator.setAppBadge(total)
  else await navigator.clearAppBadge()
}
