import { useEffect, useState } from 'react'
import { allowedEndpoint } from '#/modules/owner-push'
import type { PushChoice } from '#/modules/owner-push'
import {
  getPushSetup,
  forgetPushDevice,
  savePushDevice,
  tryPushDevice,
} from '#/server/admin/owner-push'
import {
  ownerWorker,
  asDevice,
  connectPhone,
  deviceType,
  pushSupport,
  installed,
  setOwnerBadge,
} from '#/pwa/owner-device'

type Setup = Extract<Awaited<ReturnType<typeof getPushSetup>>, { ok: true }>
type Phone = {
  readonly setup: Setup
  readonly reg: ServiceWorkerRegistration | null
  readonly subscription: PushSubscription | null
  readonly support: ReturnType<typeof pushSupport>
  readonly installed: boolean
}
interface Status {
  readonly tone: 'success' | 'warning' | 'danger'
  readonly message: string
}

async function load(): Promise<Phone> {
  const support = pushSupport()
  const reg = support === 'ready' ? await ownerWorker() : null
  // WebKit can wait indefinitely for the push service before the first permission grant.
  // Only a permitted device has a usable subscription.
  const subscription =
    reg && Notification.permission === 'granted'
      ? await reg.pushManager.getSubscription()
      : null
  const address = subscription?.endpoint
  const endpoint = address && allowedEndpoint(address) ? address : null
  const setup = await getPushSetup({ data: { endpoint } })
  if (!setup.ok) throw Error('push_setup_unavailable')
  return { setup, reg, subscription, support, installed: installed() }
}

export function thisDevice(phone: Phone) {
  return phone.setup.devices.find(
    (device) => device.id === phone.setup.currentId,
  )
}

async function save(
  phone: Phone,
  choice: PushChoice,
  total: number,
): Promise<Status> {
  if (!phone.reg) throw Error('owner_worker_unavailable')
  const { publicKey } = phone.setup
  const sub = await connectPhone(phone.reg, phone.subscription, publicKey)
  if (!sub)
    return {
      tone: 'warning',
      message: 'Permission wasn’t granted. Notifications are still off.',
    }
  const result = await savePushDevice({
    data: {
      subscription: asDevice(sub),
      applicationKey: publicKey,
      preference: choice,
      platform: deviceType(),
    },
  })
  if (!result.ok) {
    if (sub !== phone.subscription) await sub.unsubscribe()
    return {
      tone: 'warning',
      message:
        result.reason === 'limit'
          ? 'Remove an old device before adding another.'
          : 'Couldn’t connect this device. Reload and try again.',
    }
  }
  void setOwnerBadge(total).catch(() => undefined)
  return {
    tone: 'success',
    message: phone.setup.currentId
      ? 'Notification preference saved.'
      : 'Notifications are on. Send a test to check your lock screen.',
  }
}

async function remove(phone: Phone, id: string): Promise<Status> {
  await forgetPushDevice({ data: { id } })
  const current = id === phone.setup.currentId
  if (current) {
    await phone.subscription?.unsubscribe()
    if ('clearAppBadge' in navigator)
      await navigator.clearAppBadge().catch(() => undefined)
  }
  return {
    tone: 'success',
    message: current
      ? 'Notifications are off on this device.'
      : 'Device removed.',
  }
}

async function testDevice(phone: Phone): Promise<Status> {
  if (!phone.subscription) throw Error('phone_missing')
  const outcome = await tryPushDevice({
    data: { endpoint: phone.subscription.endpoint },
  })
  if (outcome === 'sent')
    return {
      tone: 'success',
      message:
        'The push service accepted the test. Check Notification Centre on this device.',
    }
  if (outcome === 'too_soon')
    return { tone: 'warning', message: 'Wait 30 seconds between tests.' }
  if (outcome === 'retry')
    return {
      tone: 'warning',
      message: 'The push service couldn’t accept the test. Try again shortly.',
    }
  return {
    tone: 'warning',
    message: 'This connection expired. Turn notifications on again.',
  }
}

export function usePhone(total: number) {
  const [phone, setPhone] = useState<Phone | null>(null)
  const [choice, choose] = useState<PushChoice>('all')
  const [busy, setBusy] = useState<string | null>(null)
  const [line, setLine] = useState<Status | null>(null)
  useEffect(() => {
    let stopped = false
    const read = async () => {
      try {
        const found = await load()
        if (stopped) return
        setPhone(found)
        choose(thisDevice(found)?.preference ?? 'all')
      } catch {
        if (!stopped)
          setLine({
            tone: 'danger',
            message:
              'Couldn’t check your devices. Reconnect and reload the page.',
          })
      }
    }
    void read()
    return () => {
      stopped = true
    }
  }, [])
  const run = async (action: string) => {
    if (busy || !phone) return
    setBusy(action)
    setLine(null)
    try {
      const status = await (action === 'save'
        ? save(phone, choice, total)
        : action === 'test'
          ? testDevice(phone)
          : remove(phone, action))
      setLine(status)
      setPhone(await load())
    } catch {
      setLine({
        tone: 'danger',
        message:
          'Couldn’t finish setup. Check your connection and notification permission, then reload to see the current status.',
      })
    } finally {
      setBusy(null)
    }
  }
  return { phone, choice, choose, busy, line, run }
}
