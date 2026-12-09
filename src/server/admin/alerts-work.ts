// The alerts page: open alerts (urgent first, then newest), the ones resolved in the last 30 days, and the owner's
// "acknowledge" and "resolve" (event kinds only: an alert a check owns clears by itself). Titles and bodies hold no personal data by construction (alert-text.ts). The link to the admin page
// is built from the kind and the stored subject, never by parsing the body; the URL line at the end of the body is
// left off the page because the link replaces it.
import { acknowledgeAlertByOwner } from '#/flows/acknowledge-alert'
import { isOwnerResolvable, resolveAlertByOwner } from '#/flows/resolve-alert'
import type { AppServices } from '#/flows/services'
import { isAdminUrl } from '#/modules/alerts'
import {
  listOpenAlerts,
  listResolvedAlertsSince,
} from '#/modules/alerts/index.server'
import type { Alert } from '#/modules/alerts/index.server'
import type { AlertKind } from '#/modules/alerts'

const OPEN_LIMIT = 200
const RESOLVED_DAYS = 30
const MS_PER_DAY = 86_400_000

/** Kinds about a device or the access points: the settings page is where the owner looks. */
const SETTINGS_KINDS: ReadonlySet<AlertKind> = new Set([
  'times_not_set',
  'device_offline',
  'battery_low',
  'keypad_nearly_full',
  'device_missing',
  'no_access_point',
])

/** Where the owner goes for this alert, or null when the alert says it all (a job, a sync, an unknown room). */
export function alertLinkPath(
  alert: Pick<Alert, 'kind' | 'subject'>,
): string | null {
  if (SETTINGS_KINDS.has(alert.kind)) return '/admin/settings'
  if (alert.subject?.type === 'stay') return `/admin/stays/${alert.subject.id}`
  return null
}

export interface AlertItem {
  readonly id: string
  readonly kind: AlertKind
  readonly severity: 'urgent' | 'normal'
  readonly title: string
  readonly body: string
  readonly createdAt: string
  readonly resolvedAt: string | null
  readonly acknowledgedAt: string | null
  /** The button is shown: open, repeating until acknowledged (mode 1) and not yet acknowledged. */
  readonly canAcknowledge: boolean
  /** Mode 2 repeats until resolved: acknowledging does not stop it, so the page says so instead of a button. */
  readonly repeatsUntilResolved: boolean
  /** Open and of an event kind no check resolves: "Resolve" is offered. Otherwise it clears by itself when fixed. */
  readonly canResolve: boolean
  readonly linkPath: string | null
}

export interface AlertsView {
  readonly open: readonly AlertItem[]
  readonly resolved: readonly AlertItem[]
}

function bodyWithoutLink(body: string, adminOrigin: string): string {
  const lines = body.split('\n')
  const last = lines.at(-1) ?? ''
  return isAdminUrl(last, adminOrigin) ? lines.slice(0, -1).join('\n') : body
}

function itemOf(alert: Alert, adminOrigin: string): AlertItem {
  const isOpen = alert.resolvedAt === null
  return {
    id: alert.id,
    kind: alert.kind,
    severity: alert.severity,
    title: alert.title,
    body: bodyWithoutLink(alert.body, adminOrigin),
    createdAt: alert.createdAt.toISOString(),
    resolvedAt: alert.resolvedAt?.toISOString() ?? null,
    acknowledgedAt: alert.acknowledgedAt?.toISOString() ?? null,
    canAcknowledge:
      isOpen && alert.repeats === 1 && alert.acknowledgedAt === null,
    repeatsUntilResolved: isOpen && alert.repeats === 2,
    canResolve: isOpen && isOwnerResolvable(alert.kind),
    linkPath: alertLinkPath(alert),
  }
}

const severityRank = (alert: Alert): number =>
  alert.severity === 'urgent' ? 0 : 1

export async function loadAlertsView(
  services: AppServices,
  now: Date,
): Promise<AlertsView> {
  const [open, resolved] = await Promise.all([
    listOpenAlerts(services.db, { limit: OPEN_LIMIT }),
    listResolvedAlertsSince(
      services.db,
      new Date(now.getTime() - RESOLVED_DAYS * MS_PER_DAY),
    ),
  ])
  // listOpenAlerts is newest first; a stable sort keeps that inside each severity.
  const sorted = [...open].sort((a, b) => severityRank(a) - severityRank(b))
  return {
    open: sorted.map((a) => itemOf(a, services.adminOrigin)),
    resolved: resolved.map((a) => itemOf(a, services.adminOrigin)),
  }
}

export type AcknowledgeOutcome = 'acknowledged' | 'not_found'

export async function acknowledgeFromAdmin(
  services: AppServices,
  alertId: string,
): Promise<AcknowledgeOutcome> {
  const result = await acknowledgeAlertByOwner(alertId, {
    db: services.db,
    now: services.now,
  })
  return result.ok ? 'acknowledged' : 'not_found'
}

export type ResolveOutcome = 'resolved' | 'not_found' | 'source_owned'

/** The owner's "Resolve" on an event alert (audited by the flow). */
export async function resolveFromAdmin(
  services: AppServices,
  alertId: string,
): Promise<ResolveOutcome> {
  const result = await resolveAlertByOwner(services.db, {
    alertId,
    now: services.now(),
  })
  return result.ok ? 'resolved' : result.error
}
