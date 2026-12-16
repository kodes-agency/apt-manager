import { useCallback, useEffect, useRef, useState } from 'react'
import { allowedEndpoint } from '#/modules/owner-push'
import type { PushChoice } from '#/modules/owner-push'
import {
  getPushSetup,
  forgetPushDevice,
  savePushDevice,
  tryPushDevice,
} from '#/server/admin/owner-push'
import {
  DeviceTimeout,
  deviceOperation,
  canBadge,
  detectPhone,
  asDevice,
  connectPhone,
  deviceType,
  installed,
  setOwnerBadge,
} from '#/pwa/owner-device'

type Setup = Extract<Awaited<ReturnType<typeof getPushSetup>>, { ok: true }>
type Phone = {
  readonly setup: Setup
  readonly reg: ServiceWorkerRegistration | null
  readonly subscription: PushSubscription | null
  readonly support: Awaited<ReturnType<typeof detectPhone>>['support']
  readonly installed: boolean
}
interface Status {
  readonly tone: 'success' | 'warning' | 'danger'
  readonly message: string
  readonly expectedId?: string | null
}

// Every network read also has an upper bound when a connection silently drops.
const requestLimit = () => AbortSignal.timeout(15000)
const enrollmentLock = 'expo-host-enrollment'

async function load(signal?: AbortSignal): Promise<Phone> {
  // The native subscription can exist before the pairing POST is even sent.
  // Wait for earlier enrollments in other tabs, without holding up a writer
  // for the duration of a slow server read.
  const { reg, subscription, support } = await ('locks' in navigator
    ? navigator.locks.request(
        enrollmentLock,
        { mode: 'shared', signal: signal ?? requestLimit() },
        detectPhone,
      )
    : detectPhone())
  const endpoint = subscription?.endpoint ?? null
  const setup = await getPushSetup({
    data: { endpoint },
    signal: signal ?? requestLimit(),
  })
  if (!setup.ok) throw Error('push_setup_unavailable')
  return { setup, reg, subscription, support, installed: installed() }
}

export function thisDevice(phone: Phone) {
  return phone.setup.devices.find(
    (device) => device.id === phone.setup.currentId,
  )
}

/** A browser can keep its local subscription after another device removes it. */
export async function refreshOwnerBadge(signal: AbortSignal) {
  if (!canBadge()) return
  const phone = await load(signal)
  if (signal.aborted || phone.support !== 'ready') return
  await setOwnerBadge(phone.setup.badge)
}

async function save(phone: Phone, choice: PushChoice): Promise<Status> {
  const current = thisDevice(phone)
  if (current) {
    const result = await savePushDevice({
      signal: requestLimit(),
      data: {
        intent: 'edit',
        id: current.id,
        version: current.version,
        preference: choice,
      },
    })
    return result.ok
      ? {
          tone: 'success',
          message: 'Notification preference saved.',
          expectedId: current.id,
        }
      : {
          tone: 'warning',
          message:
            'This device changed. Check its current settings and try again.',
        }
  }
  const { reg } = phone
  if (!reg) throw Error('owner_worker_unavailable')
  if (!('locks' in navigator)) {
    return {
      tone: 'warning',
      message:
        'Update your browser and reopen Expo Host to turn on notifications.',
    }
  }
  try {
    // Ask directly inside the tap, before any asynchronous lock or lookup.
    const permission =
      Notification.permission === 'granted'
        ? 'granted'
        : await deviceOperation(Notification.requestPermission(), 60000)
    if (permission !== 'granted')
      return {
        tone: 'warning',
        message: 'Permission wasn’t granted. Notifications are still off.',
      }
    return await navigator.locks.request(
      enrollmentLock,
      { signal: requestLimit() },
      () => {
        signalChange()
        return enroll(reg, phone.setup.publicKey, choice)
      },
    )
  } catch (error) {
    if (!(error instanceof DeviceTimeout)) throw error
    return {
      tone: 'warning',
      message:
        'The push service didn’t respond. Pairing stopped. You can try again or manage other devices below.',
    }
  }
}

const cleanupWarning: Status = {
  tone: 'warning',
  message:
    'Setup stopped. This browser could not disconnect its unsupported subscription. Check its notification settings.',
}
const unsupportedService: Status = {
  tone: 'warning',
  message:
    'This notification service isn’t supported. Use Safari on iPhone or try another browser.',
}

/** Re-read both sides of the pairing under the shared browser lock before
 * retiring a local subscription. Another tab may just have finished pairing. */
async function enroll(
  reg: ServiceWorkerRegistration,
  publicKey: string,
  choice: PushChoice,
): Promise<Status> {
  const local = await deviceOperation(reg.pushManager.getSubscription())
  if (local) {
    if (!allowedEndpoint(local.endpoint)) return unsupportedService
    const paired = await getPushSetup({
      data: { endpoint: local.endpoint },
      signal: requestLimit(),
    })
    if (!paired.ok || paired.publicKey !== publicKey)
      throw Error('setup_changed')
    if (paired.currentId)
      return {
        tone: 'success',
        message:
          'This device is already paired. Check the current notification preference.',
        expectedId: paired.currentId,
      }
  }
  const sub = await connectPhone(reg, local, publicKey)
  const subscription = asDevice(sub)
  if (!subscription) {
    // Never submit an unsupported address. Retire only the subscription
    // created by this gesture. Other devices must remain manageable.
    try {
      if (await deviceOperation(sub.unsubscribe())) return unsupportedService
    } catch {
      return cleanupWarning
    }
    return cleanupWarning
  }
  const result = await savePushDevice({
    signal: requestLimit(),
    data: {
      intent: 'pair',
      subscription,
      applicationKey: publicKey,
      preference: choice,
      platform: deviceType(),
    },
  })
  if (!result.ok) {
    // A second tab may have paired this subscription while the request was in flight.
    if (result.reason !== 'stale') await deviceOperation(sub.unsubscribe())
    return {
      tone: 'warning',
      message:
        result.reason === 'limit'
          ? 'Remove an old device before adding another.'
          : 'This device changed. Check its current settings and try again.',
    }
  }
  return {
    tone: 'success',
    message: 'Notifications are on. Send a test to check your lock screen.',
    expectedId: result.id,
  }
}

async function remove(phone: Phone, id: string): Promise<Status> {
  const removed = await forgetPushDevice({
    data: { id },
    signal: requestLimit(),
  })
  if (!removed)
    return {
      tone: 'warning',
      message:
        'Removal wasn’t confirmed. Review the refreshed device list and remove any phone you don’t recognise.',
    }
  const current = id === phone.setup.currentId
  if (current && phone.subscription) {
    void setOwnerBadge(0).catch(() => undefined)
    try {
      await deviceOperation(phone.subscription.unsubscribe())
    } catch {
      return {
        tone: 'warning',
        message:
          'Delivery stopped on the server. This device couldn’t finish disconnecting. Check its notification settings.',
        expectedId: null,
      }
    }
  }
  return {
    tone: 'success',
    ...(current ? { expectedId: null } : {}),
    message: current
      ? 'Notifications are off on this device.'
      : 'Device removed.',
  }
}

async function testDevice(phone: Phone): Promise<Status> {
  if (!phone.subscription) throw Error('phone_missing')
  const outcome = await tryPushDevice({
    signal: requestLimit(),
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

// Only browser gestures write settings. Keep the pending promise across SPA
// navigation. The other tabs only need to know that they should read again.
let pendingWrite: Promise<Status> | undefined
const changeKey = 'expo-host-device-changes'
let deviceChannel: BroadcastChannel | undefined
function changes() {
  if (typeof BroadcastChannel === 'undefined') return
  try {
    return (deviceChannel ??= new BroadcastChannel(changeKey))
  } catch {
    // Storage restrictions can disable inter-tab communication. Focus still refreshes.
    return undefined
  }
}
function signalChange() {
  const channel = changes()
  if (channel) {
    channel.postMessage('refresh')
    return
  }
  // No phone identifiers or settings in storage. When broadcasting is
  // unavailable, the storage event also reaches an already-open window.
  try {
    localStorage.setItem(changeKey, 'refresh')
    localStorage.removeItem(changeKey)
  } catch {
    // Restricted storage still has the enrollment lock and focus checks.
    return
  }
}
function track(change: Promise<Status>) {
  pendingWrite = change.finally(() => {
    pendingWrite = undefined
    signalChange()
  })
  return pendingWrite
}

const unknownStatus: Status = {
  tone: 'danger',
  message:
    'Device status unknown. Check your connection and reload to verify which devices receive notifications before sharing this phone.',
}

export function usePhone() {
  const [phone, setPhone] = useState<Phone | null>(null)
  const [draft, setDraft] = useState<{
    version: string | undefined
    choice: PushChoice
  } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [line, setLine] = useState<Status | null>(null)
  const revision = useRef<symbol | null>(null)
  const writing = useRef(false)
  const current = phone ? thisDevice(phone) : undefined
  const choice =
    draft && draft.version === current?.version
      ? draft.choice
      : (current?.preference ?? 'all')
  useEffect(() => {
    if (phone?.support === 'ready')
      void setOwnerBadge(phone.setup.badge).catch(() => undefined)
  }, [phone])
  const choose = (value: PushChoice) =>
    setDraft({ version: current?.version, choice: value })

  // Focus, visibility and reconnect can arrive together or while a permission
  // prompt is closing. Only the newest read can publish state across tabs.
  const read = useCallback(async (status: Status | null = null) => {
    if (writing.current) return
    const turn = Symbol()
    revision.current = turn
    setBusy('checking')
    setLine(null)
    try {
      const outcome = status ?? (pendingWrite ? await pendingWrite : null)
      if (revision.current !== turn) return
      const updated = await load()
      if (revision.current !== turn) return
      if (
        outcome?.expectedId !== undefined &&
        updated.setup.currentId !== outcome.expectedId
      ) {
        setPhone(null)
        setLine(unknownStatus)
        return
      }
      const version = thisDevice(updated)?.version
      // Keep the owner's choice through failed pairing, tests and other-device
      // changes. A different pairing or saved revision owns its own preference.
      setDraft((previous) => (previous?.version === version ? previous : null))
      setPhone(updated)
      setLine(outcome)
    } catch {
      if (revision.current !== turn) return
      setPhone(null)
      setLine(unknownStatus)
    } finally {
      if (revision.current === turn) setBusy(null)
    }
  }, [])
  useEffect(() => {
    const resume = () => {
      if (!document.hidden) void read()
    }
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) resume()
    }
    const channel = changes()
    const changed = () => void read()
    const storage = (event: StorageEvent) => {
      if (event.key === changeKey && event.newValue === 'refresh') changed()
    }
    window.addEventListener('storage', storage)
    channel?.addEventListener('message', changed)
    void read()
    document.addEventListener('visibilitychange', resume)
    window.addEventListener('focus', resume)
    window.addEventListener('online', resume)
    window.addEventListener('pageshow', restore)
    return () => {
      revision.current = null
      window.removeEventListener('storage', storage)
      channel?.removeEventListener('message', changed)
      document.removeEventListener('visibilitychange', resume)
      window.removeEventListener('focus', resume)
      window.removeEventListener('online', resume)
      window.removeEventListener('pageshow', restore)
    }
  }, [read])

  const run = async (action: string) => {
    if (busy || !phone || writing.current || pendingWrite) return
    const turn = Symbol()
    revision.current = turn
    writing.current = true
    setBusy(action)
    setLine(null)
    try {
      const status = await track(
        action === 'save'
          ? save(phone, choice)
          : action === 'test'
            ? testDevice(phone)
            : remove(phone, action),
      )
      if (turn !== revision.current) return
      writing.current = false
      await read(status)
    } catch {
      // The write may have succeeded even if its response was lost.
      if (turn !== revision.current) return
      writing.current = false
      setPhone(null)
      setBusy(null)
      setLine(unknownStatus)
    }
  }
  return { phone, choice, choose, busy, line, run }
}
