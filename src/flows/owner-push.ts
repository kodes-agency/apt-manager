// Independent of Telegram and email flags. A phone gets one notification per new group of
// open alerts, even if a primary channel already delivered it or an urgent alert repeats.
import {
  countOpenAlerts,
  openAlertSignals,
} from '#/modules/alerts/index.server'
import { recordAudit } from '#/modules/audit/index.server'
import {
  notificationFor,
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

type Deps = Pick<
  AppServices,
  'db' | 'cipher' | 'now' | 'ownerPush' | 'adminOrigin'
>
const unavailable = { ok: false, reason: 'unavailable' } as const

function publicDevice(device: OwnerDevice) {
  const { id, platform, preference, addedAt, lastPushedAt, lastFailedAt } =
    device
  return { id, platform, preference, addedAt, lastPushedAt, lastFailedAt }
}

export async function preparePush(
  owner: string,
  endpoint: string | null,
  deps: Deps,
) {
  const { ownerPush, adminOrigin, db, cipher } = deps
  if (!ownerPush) return { ok: false } as const
  const saved = await prepareRegistry(
    db,
    cipher,
    adminOrigin,
    ownerPush.generateKeys,
  )
  if (!saved || saved.origin !== adminOrigin) return { ok: false } as const
  const mine = saved.devices.filter((d) => d.owner === owner)
  return {
    ok: true as const,
    publicKey: saved.keys.publicKey,
    currentId:
      mine.find((d) => d.subscription.endpoint === endpoint)?.id ?? null,
    devices: mine.map(publicDevice),
  }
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
  const { applicationKey, subscription, platform, preference } = parsed.data
  return deps.db.transaction(async (tx) => {
    const saved = await lockedRegistry(tx, deps)
    if (!saved || saved.keys.publicKey !== applicationKey) return unavailable
    const existing = saved.devices.find(
      (d) => d.subscription.endpoint === subscription.endpoint,
    )
    if (existing && existing.owner !== owner) return unavailable
    if (!existing && saved.devices.length >= DEVICE_LIMIT)
      return { ok: false, reason: 'limit' } as const
    const now = deps.now()
    const device: OwnerDevice = {
      id: existing?.id ?? newId(),
      version: newId(),
      owner,
      subscription,
      preference,
      platform,
      addedAt: existing?.addedAt ?? now.toISOString(),
      activityFrom:
        existing?.preference === preference
          ? existing.activityFrom
          : now.toISOString(),
      activitySeen:
        existing?.preference === preference ? existing.activitySeen : [],
      seen:
        existing?.preference === preference
          ? existing.seen
          : (await openAlertSignals(tx)).map(signalKey),
      lastPushedAt: existing?.lastPushedAt ?? null,
      lastFailedAt: existing?.lastFailedAt ?? null,
    }
    const devices = [...saved.devices.filter((d) => d.id !== device.id), device]
    await savePushRegistry(tx, deps.cipher, { ...saved, devices })
    await audit(tx, existing ? 'updated' : 'enabled')
    return { ok: true, id: device.id } as const
  })
}

export function removePushDevice(owner: string, id: string, deps: Deps) {
  return deps.db.transaction(async (tx) => {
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
    // Never bring a removed phone back or overwrite a preference saved while the send was in flight.
    const found = saved?.devices.find((d) => d.version === device.version)
    if (!saved || !found) return
    const when = deps.now().toISOString()
    const devices = saved.devices.flatMap((d) => {
      if (d.id !== found.id) return [d]
      if (result === 'gone') return []
      if (result === 'retry') return [{ ...d, lastFailedAt: when }]
      return [
        {
          ...d,
          ...snapshot,
          lastPushedAt: when,
          lastFailedAt: null,
        },
      ]
    })
    await savePushRegistry(tx, deps.cipher, { ...saved, devices })
    if (result === 'gone') await audit(tx, 'expired')
    if (snapshot === null)
      await recordAudit(tx, {
        actor: 'owner',
        action: 'owner_push_test',
        subjectType: 'integration',
        subjectId: 'alert_channels',
        details: { result },
      })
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
  const saved = await readPushRegistry(deps.db, deps.cipher)
  if (!saved || saved.origin !== deps.adminOrigin) return 'missing'
  const device = saved.devices.find(
    (d) => d.owner === owner && d.subscription.endpoint === endpoint,
  )
  if (!device) return 'missing'
  const badge = await countOpenAlerts(deps.db)
  return send(
    deps,
    saved,
    device,
    { kind: 'test', count: 0, badge, urgent: false },
    null,
  )
}

/** The alert delivery job holds the common lease. An unavailable phone must never fail that job. */
export async function deliverOwnerPush(deps: Deps) {
  if (!deps.ownerPush) return
  try {
    const saved = await readPushRegistry(deps.db, deps.cipher)
    if (!saved?.devices.length || saved.origin !== deps.adminOrigin) return
    // A replacement owner must never continue sending notifications to a previous owner's phones.
    const owner = await activeOwnerId(deps.db)
    const current = saved.devices.filter((device) => device.owner === owner)
    if (!current.length) return
    const alerts = await openAlertSignals(deps.db)
    if (!alerts.length) return
    const snapshot = alerts.map(signalKey)
    // At most eight subscriptions, each with a bounded send. Never hold the database lock across HTTP.
    const settled = await Promise.allSettled(
      current.map(async (device) => {
        const notice = notificationFor(alerts, device.preference, device.seen)
        if (!notice) return 'quiet'
        return send(deps, saved, device, notice, { seen: snapshot })
      }),
    )
    const failed = settled.filter(
      (s) => s.status === 'rejected' || s.value === 'retry',
    ).length
    if (failed) logErrorFields('owner_push_deferred', { failed })
  } catch {
    logErrorFields('owner_push_unavailable', {})
  }
}

const ACTIVITY_LEASE = 'owner-guest-activity'

/** Separate from door-code work and the alert delivery lease. Link and form events can arrive
 * concurrently, and the next five-minute run recovers after a restart or missed fast attempt. */
export async function deliverOwnerActivity(deps: Deps) {
  if (!deps.ownerPush) return
  const lease = createJobLease(deps.db)
  const holder = newId()
  try {
    const registry = await readPushRegistry(deps.db, deps.cipher)
    if (
      registry?.origin !== deps.adminOrigin ||
      !registry.devices.some((d) => d.preference === 'all')
    )
      return
    if (!(await lease.take(ACTIVITY_LEASE, holder, 90))) return
    try {
      const saved = await readPushRegistry(deps.db, deps.cipher)
      if (!saved || saved.origin !== deps.adminOrigin) return
      const owner = await activeOwnerId(deps.db)
      const devices = saved.devices.filter(
        (d) => d.preference === 'all' && d.owner === owner,
      )
      if (!devices.length) return
      const events = await listGuestActivity(deps.db, deps.now(), 1)
      if (!events.length) return
      const badge = await countOpenAlerts(deps.db)
      const activitySeen = events.map(activityKey)
      const attempts = await Promise.allSettled(
        devices.map(async (device) => {
          const notice = activityNotice(events, device, badge)
          if (!notice) return 'quiet'
          return send(deps, saved, device, notice, { activitySeen })
        }),
      )
      const failed = attempts.filter(
        (a) => a.status === 'rejected' || a.value === 'retry',
      ).length
      if (failed) logErrorFields('owner_push_deferred', { failed })
    } finally {
      await lease.release(ACTIVITY_LEASE, holder)
    }
  } catch {
    logErrorFields('owner_activity_unavailable', {})
  }
}
