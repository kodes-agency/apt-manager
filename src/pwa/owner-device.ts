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
export function asDevice(subscription: PushSubscription): DeviceSubscription {
  const { endpoint, keys } = subscription.toJSON()
  if (!endpoint || !allowedEndpoint(endpoint) || !keys?.auth || !keys.p256dh)
    throw Error('unsupported_subscription')
  return { endpoint, keys: { auth: keys.auth, p256dh: keys.p256dh } }
}

/** Called directly in the button gesture. iOS will not prompt during an effect or on page load. */
export async function connectPhone(
  reg: ServiceWorkerRegistration,
  current: PushSubscription | null,
  publicKey: string,
) {
  const permission =
    Notification.permission === 'granted'
      ? 'granted'
      : await Notification.requestPermission()
  if (permission !== 'granted') return null
  const key = applicationKey(publicKey)
  const existing = current?.options.applicationServerKey
  if (
    current &&
    existing &&
    new Uint8Array(existing).length === key.length &&
    key.every((b, i) => b === new Uint8Array(existing)[i])
  )
    return current
  if (current) await current.unsubscribe()
  return reg.pushManager.subscribe({
    applicationServerKey: key,
    userVisibleOnly: true,
  })
}

export async function setOwnerBadge(total: number) {
  if (
    !('setAppBadge' in navigator) ||
    !installed() ||
    pushSupport() !== 'ready' ||
    Notification.permission !== 'granted'
  )
    return
  const reg = await ownerWorker()
  if (!(await reg.pushManager.getSubscription())) return
  if (total > 0) await navigator.setAppBadge(total)
  else await navigator.clearAppBadge()
}
