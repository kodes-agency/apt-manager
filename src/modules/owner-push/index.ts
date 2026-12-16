// An opt-in copy of a new owner alert. Only the category and counts reach a locked phone.
export const PUSH_CHOICES = ['all', 'alerts', 'urgent', 'reports'] as const
export const DEVICE_TYPES = [
  'iPhone',
  'iPad',
  'Mac',
  'Android',
  'Browser',
] as const
export type PushChoice = (typeof PUSH_CHOICES)[number]
export type DeviceType = (typeof DEVICE_TYPES)[number]
export interface DeviceSubscription {
  readonly endpoint: string
  readonly keys: { readonly p256dh: string; readonly auth: string }
}
export interface SigningKeys {
  readonly publicKey: string
  readonly privateKey: string
}
export interface PushNotice {
  readonly kind:
    | 'alerts'
    | 'problem'
    | 'esti'
    | 'test'
    | 'arrival'
    | 'missing'
    | 'opened'
    | 'completed'
    | 'activity'
  readonly count: number
  readonly urgent: boolean
  readonly badge: number
}
export interface PushRequest {
  readonly subscription: DeviceSubscription
  readonly keys: SigningKeys
  readonly message: PushNotice
  readonly origin: string
}
export type PushResult = 'sent' | 'gone' | 'retry'
export interface OwnerPush {
  readonly generateKeys: () => SigningKeys
  readonly send: (request: PushRequest) => Promise<PushResult>
}

/** Subscription endpoints are capabilities. Accept known push services only, even after decryption. */
export function allowedEndpoint(value: string): boolean {
  if (value.length > 2048) return false
  // iOS 16.4 supports Web Push, but lacks URL.canParse.
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return false
  }
  if (
    url.href !== value ||
    url.protocol !== 'https:' ||
    url.port ||
    url.username ||
    url.password ||
    url.hash ||
    url.search ||
    url.pathname.length < 2
  )
    return false
  if (url.hostname === 'web.push.apple.com') return true
  if (url.hostname === 'fcm.googleapis.com')
    return url.pathname.startsWith('/fcm/send/')
  return (
    url.hostname === 'updates.push.services.mozilla.com' &&
    url.pathname.startsWith('/wpush/')
  )
}

interface Candidate {
  readonly id: string
  readonly kind: string
  readonly severity: 'urgent' | 'normal'
}
/** Delivery bookkeeping must not trigger another push. An urgent upgrade in the same row must. */
export function signalKey(alert: Candidate) {
  return alert.id + ':' + alert.severity
}
function wanted(alert: Candidate, choice: PushChoice) {
  return (
    choice === 'all' ||
    choice === 'alerts' ||
    (choice === 'urgent' && alert.severity === 'urgent') ||
    (choice === 'reports' && alert.kind === 'problem_report')
  )
}

/** On a filter change, skip old alerts added by the new filter. Leave unacknowledged
 * alerts that both filters include pending, including those waiting to retry. */
export function preferenceBaseline(
  alerts: readonly Candidate[],
  previous: { preference: PushChoice; seen: readonly string[] },
  choice: PushChoice,
) {
  const seen = new Set(previous.seen)
  return alerts
    .filter(
      (alert) =>
        seen.has(signalKey(alert)) ||
        !wanted(alert, previous.preference) ||
        !wanted(alert, choice),
    )
    .map(signalKey)
}

function category(fresh: readonly Candidate[]): PushNotice['kind'] {
  if (fresh.some((a) => a.kind === 'checkin_missing_arrival_day'))
    return 'arrival'
  if (fresh.every((a) => a.kind === 'checkin_missing')) return 'missing'
  if (fresh.every((a) => a.kind === 'problem_report')) return 'problem'
  if (fresh.every((a) => a.kind === 'esti_reminder')) return 'esti'
  return 'alerts'
}

/** One visible notification for a burst of alerts. The badge counts the entire open inbox. */
export function notificationFor(
  alerts: readonly Candidate[],
  choice: PushChoice,
  seen: readonly string[],
): PushNotice | null {
  const previous = new Set(seen)
  const fresh = alerts.filter(
    (a) => !previous.has(signalKey(a)) && wanted(a, choice),
  )
  if (!fresh.length) return null
  return {
    kind: category(fresh),
    count: fresh.length,
    badge: alerts.length,
    urgent: fresh.some((a) => a.severity === 'urgent'),
  }
}

export interface GuestEvent {
  readonly stayId: string
  readonly kind: 'opened' | 'completed'
  readonly at: string
}
export function activityKey(event: GuestEvent) {
  return [event.stayId, event.kind, event.at].join('/')
}
/** A temporary disappearance from the query (for example a no-show) is not a new event.
 * Keys end in the event's ISO timestamp and stay relevant only for the recovery window. */
export function rememberActivity(
  previous: readonly string[],
  delivered: readonly string[],
  now: Date,
) {
  const cutoff = now.getTime() - 86_400_000
  return [...new Set([...previous, ...delivered])].filter(
    (key) => Date.parse(key.slice(key.lastIndexOf('/') + 1)) >= cutoff,
  )
}

/** Reopening a link retains the original event. A replacement has a new first open. */
export function activityNotice(
  events: readonly GuestEvent[],
  device: {
    readonly preference: PushChoice
    readonly activityFrom: string
    readonly activitySeen: readonly string[]
  },
  badge: number,
): PushNotice | null {
  if (device.preference !== 'all') return null
  const seen = new Set(device.activitySeen)
  const fresh = events.filter(
    (event) => event.at > device.activityFrom && !seen.has(activityKey(event)),
  )
  if (!fresh.length) return null
  const first = fresh[0].kind
  return {
    kind: fresh.every((event) => event.kind === first) ? first : 'activity',
    count: fresh.length,
    urgent: false,
    badge,
  }
}
