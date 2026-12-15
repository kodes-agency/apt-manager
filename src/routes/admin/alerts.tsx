// Alerts: what is open now (urgent first, then newest), and what was resolved in the last 30 days. "Acknowledge"
// stops the repeats of a way-in alert on Telegram (decision 84); it does not resolve anything. "Resolve" closes an
// event alert (a guest's "Code not working?", a code change, a problem report) that no check would ever close; the
// others clear by themselves once their cause is fixed.
import { Link, createFileRoute } from '@tanstack/react-router'
import { getAlertsView } from '#/server/admin/alerts'
import { EmptyState, Heading, Icon, Stack, buttonClassName } from '#/ui'
import { AlertCard } from './-ops/AlertCard'
import { AdminRouteError, AdminRoutePending } from './-shared/AdminFailure'

export const Route = createFileRoute('/admin/alerts')({
  loader: () => getAlertsView(),
  head: () => ({ meta: [{ title: 'Alerts · admin' }] }),
  component: Alerts,
  errorComponent: AdminRouteError,
  pendingComponent: AdminRoutePending,
})

function Alerts() {
  const { open, resolved } = Route.useLoaderData()
  return (
    <Stack gap="xl">
      <Stack as="section" gap="md" labelledBy="open-alerts-heading">
        <header className="owner-page-title">
          <Heading
            level={1}
            id="open-alerts-heading"
            kicker={open.length === 1 ? '1 open' : `${open.length} open`}
          >
            Alerts
          </Heading>
          <Link
            to="/admin/notifications"
            className={buttonClassName({ variant: 'secondary', size: 'sm' })}
          >
            <Icon name="phone" /> Notifications
          </Link>
        </header>
        {open.length === 0 ? (
          <EmptyState title="Nothing open" titleLevel={2}>
            No alert needs you right now.
          </EmptyState>
        ) : (
          <ul className="ops-list" aria-label="Open alerts">
            {open.map((alert) => (
              <AlertCard key={alert.id} alert={alert} titleLevel={2} />
            ))}
          </ul>
        )}
      </Stack>
      <Stack as="section" gap="md" labelledBy="resolved-alerts-heading">
        <Heading level={2} id="resolved-alerts-heading">
          Resolved in the last 30 days
        </Heading>
        {resolved.length === 0 ? (
          <EmptyState title="None resolved lately" titleLevel={3}>
            Resolved alerts stay here for 30 days.
          </EmptyState>
        ) : (
          <ul className="ops-list" aria-label="Resolved alerts">
            {resolved.map((alert) => (
              <AlertCard key={alert.id} alert={alert} titleLevel={3} />
            ))}
          </ul>
        )}
      </Stack>
    </Stack>
  )
}
