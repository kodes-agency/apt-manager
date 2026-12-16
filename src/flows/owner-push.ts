// Independent of Telegram and email flags. A phone gets one notification per new group of
// open alerts, even if a primary channel already delivered it or an urgent alert repeats.
import {
  countOpenAlerts,
  openAlertSignals,
} from '#/modules/alerts/index.server'
import { recordAudit } from '#/modules/audit/index.server'
import {
  notificationFor,
  preferenceBaseline,
  rememberActivity,
  signalKey,
  activityKey,
  activityNotice,
} from '#/modules/owner-push'
import type { PushNotice, PushResult } from '#/modules/owner-push'
import {
  DEVICE_LIMIT,
  prepareRegistry,
  readPushRegistry,
  savePushRegistry,
  subscribeInput,
} from '#/modules/owner-push/index.server'
import type {
  OwnerDevice,
  PushRegistry,
  SubscribeInput,
} from '#/modules/owner-push/index.server'
import type { AppDb } from '#/platform/db/client'
import { activeOwnerId } from '#/platform/db/owner'
import { createJobLease } from '#/platform/jobs/lease'
import { listGuestActivity } from './list-upcoming-stays'
import { logErrorFields } from '#/platform/log'
import { newId } from '#/shared/ids'
import type { AppServices } from './services'
import type { StartLater } from './scheduled/start-later'

// Allow the 4.5 second provider deadline and local bookkeeping to finish.
export const PUSH_RETRY_MS = 7000

type Deps = Pick<
  AppServices,
  'db' | 'cipher' | 'now' | 'ownerPush' | 'adminOrigin'
>
const unavailable = { ok: false, reason: 'unavailable' } as const

function publicDevice(device: OwnerDevice) {
  const { id, platform, preference, addedAt, lastPushedAt, lastFailedAt } =
    device
  return {
    id,
    version: device.version,
    platform,
    preference,
    addedAt,
    lastPushedAt,
    lastFailedAt,
  }
}

export async function preparePush(
  owner: string,
  endpoint: string | null,
  deps: Deps,
) {
  const { ownerPush, adminOrigin, db, cipher } = deps
  if (!ownerPush) return { ok: false } as const
  return db.transaction(async (tx) => {
    if ((await activeOwnerId(tx, true)) !== owner) return { ok: false } as const
    const initial = await prepareRegistry(
      tx,
      cipher,
      adminOrigin,
      ownerPush.generateKeys,
    )
    if (!initial || initial.origin !== adminOrigin)
      return { ok: false } as const
    let saved = initial
    // prepareRegistry holds the row lock through this transaction. Recreating
    // the single owner invalidates the former account's installations.
    if (initial.devices.some((d) => d.owner !== owner)) {
      saved = {
        ...initial,
        devices: initial.devices.filter((d) => d.owner === owner),
      }
      await savePushRegistry(tx, cipher, saved)
      await audit(tx, 'expired')
    }
    const currentId =
      saved.devices.find((d) => d.subscription.endpoint === endpoint)?.id ??
      null
    return {
      ok: true as const,
      publicKey: saved.keys.publicKey,
      currentId,
      badge: currentId ? await countOpenAlerts(tx) : 0,
      devices: saved.devices.map(publicDevice),
    }
  })
}

function audit(
  tx: AppDb,
  change: 'enabled' | 'updated' | 'removed' | 'expired',
) {
  return recordAudit(tx, {
    actor: change === 'expired' ? 'system' : 'owner',
    action: 'owner_push_changed',
    subjectType: 'integration',
    subjectId: 'alert_channels',
    details: { change },
  })
}

async function lockedRegistry(tx: AppDb, deps: Deps) {
  const saved = await readPushRegistry(tx, deps.cipher, true)
  return saved?.origin === deps.adminOrigin ? saved : null
}

export async function changePushDevice(
  owner: string,
  input: SubscribeInput,
  deps: Deps,
) {
  const parsed = subscribeInput.safeParse(input)
  if (!parsed.success || !deps.ownerPush) return unavailable
  const change = parsed.data
  const { preference } = change
  return deps.db.transaction(async (tx) => {
    if ((await activeOwnerId(tx, true)) !== owner) return unavailable
    const saved = await lockedRegistry(tx, deps)
    if (!saved) return unavailable
    const when = deps.now().toISOString()
    let device: OwnerDevice
    if (change.intent === 'edit') {
      const existing = saved.devices.find(
        (d) =>
          d.id === change.id &&
          d.version === change.version &&
          d.owner === owner,
      )
      if (!existing) return { ok: false, reason: 'stale' } as const
      if (existing.preference === preference)
        return { ok: true, id: existing.id } as const
      device = {
        ...existing,
        version: newId(),
        preference,
        activityFrom: when,
        activitySeen: [],
        seen: preferenceBaseline(
          await openAlertSignals(tx),
          existing,
          preference,
        ),
      }
    } else {
      const { applicationKey, subscription, platform } = change
      if (saved.keys.publicKey !== applicationKey) return unavailable
      if (
        saved.devices.some(
          (d) => d.subscription.endpoint === subscription.endpoint,
        )
      )
        return { ok: false, reason: 'stale' } as const
      if (saved.devices.length >= DEVICE_LIMIT)
        return { ok: false, reason: 'limit' } as const
      device = {
        id: newId(),
        version: newId(),
        owner,
        subscription,
        preference,
        platform,
        addedAt: when,
        activityFrom: when,
        activitySeen: [],
        seen: (await openAlertSignals(tx)).map(signalKey),
        lastPushedAt: null,
        lastFailedAt: null,
      }
    }
    const devices = [...saved.devices.filter((d) => d.id !== device.id), device]
    await savePushRegistry(tx, deps.cipher, { ...saved, devices })
    await audit(tx, change.intent === 'edit' ? 'updated' : 'enabled')
    return { ok: true, id: device.id } as const
  })
}

export function removePushDevice(owner: string, id: string, deps: Deps) {
  if (!deps.ownerPush) return Promise.resolve(false)
  return deps.db.transaction(async (tx) => {
    if ((await activeOwnerId(tx, true)) !== owner) return false
    const saved = await lockedRegistry(tx, deps)
    if (!saved) return false
    const devices = saved.devices.filter(
      (d) => d.owner !== owner || d.id !== id,
    )
    if (devices.length === saved.devices.length) return false
    await savePushRegistry(tx, deps.cipher, { ...saved, devices })
    await audit(tx, 'removed')
    return true
  })
}

interface Attempt {
  readonly device: OwnerDevice
  readonly result: PushResult
  readonly snapshot: { seen: string[] } | { activitySeen: string[] } | null
}

async function recordAttempt(
  deps: Deps,
  { device, result, snapshot }: Attempt,
) {
  await deps.db.transaction(async (tx) => {
    const saved = await lockedRegistry(tx, deps)
    // A completed owner test belongs in the audit even if the phone was
    // removed or replaced while the provider was processing the request.
    if (snapshot === null)
      await recordAudit(tx, {
        actor: 'owner',
        action: 'owner_push_test',
        subjectType: 'integration',
        subjectId: 'alert_channels',
        details: { result },
      })
    // A pairing's ID is immutable. Removing the device loses this ID, even if the
    // browser later enrolls the same endpoint. An edit preserves delivery in flight.
    const found = saved?.devices.find(
      (d) => d.id === device.id && d.owner === device.owner,
    )
    if (!saved || !found) return
    const when = deps.now().toISOString()
    const devices = saved.devices.flatMap((d) => {
      if (d.id !== found.id) return [d]
      if (result === 'gone') return []
      if (result === 'retry') return [{ ...d, lastFailedAt: when }]
      const updated = { ...d, lastPushedAt: when, lastFailedAt: null }
      if (!snapshot) return [updated]
      if ('activitySeen' in snapshot) {
        if (d.version !== device.version) return [updated]
        return [
          {
            ...updated,
            activitySeen: rememberActivity(
              d.activitySeen,
              snapshot.activitySeen,
              new Date(when),
            ),
          },
        ]
      }
      const seen =
        d.version === device.version
          ? snapshot.seen
          : [...new Set([...d.seen, ...snapshot.seen])]
      return [{ ...updated, seen }]
    })
    await savePushRegistry(tx, deps.cipher, { ...saved, devices })
    if (result === 'gone') await audit(tx, 'expired')
  })
}

async function send(
  deps: Deps,
  saved: PushRegistry,
  device: OwnerDevice,
  message: PushNotice,
  snapshot: Attempt['snapshot'],
) {
  if (!deps.ownerPush) return 'retry'
  const result = await deps.ownerPush.send({
    subscription: device.subscription,
    keys: saved.keys,
    origin: saved.origin,
    message,
  })
  await recordAttempt(deps, { device, result, snapshot })
  return result
}

export async function testPushDevice(
  owner: string,
  endpoint: string,
  deps: Deps,
) {
  if (!deps.ownerPush) return 'missing'
  const badge = await countOpenAlerts(deps.db)
  const saved = await recipients(deps)
  if (!saved) return 'missing'
  const device = saved.devices.find(
    (d) => d.owner === owner && d.subscription.endpoint === endpoint,
  )
  if (!device) return 'missing'
  return send(
    deps,
    saved,
    device,
    { kind: 'test', count: 0, badge, urgent: false },
    null,
  )
}

/** Each push stream serializes its own attempts. No network request holds a
 * registry row lock or the lease used for door codes and primary delivery. */
async function underPushLease(
  deps: Deps,
  stream: 'alerts' | 'activity',
  retry: StartLater | undefined,
  work: (initial: PushRegistry) => Promise<void>,
) {
  if (!deps.ownerPush) return
  const name = stream === 'alerts' ? 'owner-alert-push' : 'owner-guest-activity'
  const lease = createJobLease(deps.db)
  const holder = newId()
  try {
    // A guest visit with no interested phone should not need a lease or history query.
    const initial = await readPushRegistry(deps.db, deps.cipher)
    if (
      initial?.origin !== deps.adminOrigin ||
      !initial.devices.some(
        (d) => stream === 'alerts' || d.preference === 'all',
      )
    )
      return
    if (!(await lease.take(name, holder, 90))) {
      // The holder may have read before this event committed. One follow-up
      // rereads everything under the same lease and cannot retry itself.
      retry?.(
        () => underPushLease(deps, stream, undefined, work),
        PUSH_RETRY_MS,
      )
      return
    }
    try {
      await work(initial)
    } finally {
      await lease.release(name, holder)
    }
  } catch {
    logErrorFields(
      stream === 'alerts'
        ? 'owner_push_unavailable'
        : 'owner_activity_unavailable',
      {},
    )
  }
}

/** Collect the events first. Resolve the audience afterwards so a device removed
 * before an event occurred (or an owner replaced since the precheck) cannot receive it. */
async function recipients(deps: Deps) {
  return deps.db.transaction(async (tx) => {
    const owner = await activeOwnerId(tx, true)
    if (!owner) return null
    const saved = await readPushRegistry(tx, deps.cipher)
    if (!saved || saved.origin !== deps.adminOrigin) return null
    return { ...saved, devices: saved.devices.filter((d) => d.owner === owner) }
  })
}

async function settle(attempts: Promise<PushResult | 'quiet'>[]) {
  const settled = await Promise.allSettled(attempts)
  const failed = settled.filter(
    (s) => s.status === 'rejected' || s.value === 'retry',
  ).length
  if (failed) logErrorFields('owner_push_deferred', { failed })
}

export function deliverOwnerPush(deps: Deps, retry?: StartLater) {
  return underPushLease(deps, 'alerts', retry, async (initial) => {
    const alerts = await openAlertSignals(deps.db)
    if (!alerts.length) return
    const snapshot = alerts.map(signalKey)
    const saved = await recipients(deps)
    if (!saved) return
    await settle(
      saved.devices.map(async (device) => {
        // A freshly paired or edited device has a newer baseline. Its next sweep
        // will see the current alerts, including pending retries and resolutions.
        const unchanged = initial.devices.some(
          (d) => d.id === device.id && d.version === device.version,
        )
        if (!unchanged) return 'quiet' as const
        const notice = notificationFor(alerts, device.preference, device.seen)
        if (!notice) return 'quiet' as const
        return send(deps, saved, device, notice, { seen: snapshot })
      }),
    )
  })
}

/** Link opens and guest submissions can arrive concurrently. A scheduled attempt
 * recovers after a restart or missed immediate delivery. */
export function deliverOwnerActivity(deps: Deps, retry?: StartLater) {
  return underPushLease(deps, 'activity', retry, async () => {
    const events = await listGuestActivity(deps.db, deps.now(), 1)
    if (!events.length) return
    const badge = await countOpenAlerts(deps.db)
    const activitySeen = events.map(activityKey)
    const saved = await recipients(deps)
    if (!saved) return
    await settle(
      saved.devices.map(async (device) => {
        const notice = activityNotice(events, device, badge)
        if (!notice) return 'quiet' as const
        return send(deps, saved, device, notice, { activitySeen })
      }),
    )
  })
}
