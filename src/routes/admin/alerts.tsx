// Alerts: what is open now (urgent first, then newest), and what was resolved in the last 30 days. "Acknowledge"
// stops the repeats of a way-in alert on Telegram (decision 84); it does not resolve anything. "Resolve" closes an
// event alert (a guest's "Code not working?", a code change, a problem report) that no check would ever close; the
// others clear by themselves once their cause is fixed.
import { Link, createFileRoute } from '@tanstack/react-router'
import * as z from 'zod/mini'
import { getAlertsView } from '#/server/admin/alerts'
import {
  Cluster,
  EmptyState,
  Heading,
  Icon,
  Stack,
  Text,
  buttonClassName,
} from '#/ui'
import { AlertCard } from './-ops/AlertCard'
import { AdminRouteError, AdminRoutePending } from './-shared/AdminFailure'

export const Route = createFileRoute('/admin/alerts')({
  validateSearch: z.object({
    page: z.optional(z.catch(z.int().check(z.gte(1)), 1)),
  }),
  loaderDeps: ({ search }) => ({ page: search.page ?? 1 }),
  loader: ({ deps }) => getAlertsView({ data: deps }),
  head: () => ({ meta: [{ title: 'Alerts · admin' }] }),
  component: Alerts,
  errorComponent: AdminRouteError,
  pendingComponent: AdminRoutePending,
})

function AlertPages({ position }: { readonly position: 'top' | 'bottom' }) {
  const { page, pages } = Route.useLoaderData()
  if (pages < 2) return null
  const back = page - 1
  const button = buttonClassName({ variant: 'secondary', size: 'sm' })
  return (
    <nav aria-label={position === 'top' ? 'Alert pages' : 'More alert pages'}>
      <Cluster gap="sm">
        {page > 1 ? (
          <Link
            className={button}
            to="/admin/alerts"
            search={{ page: back === 1 ? undefined : back }}
          >
            Previous
          </Link>
        ) : null}
        <Text size="sm" tone="soft">
          Page {page} of {pages}
        </Text>
        {page < pages ? (
          <Link
            className={button}
            to="/admin/alerts"
            search={{ page: page + 1 }}
          >
            Next
          </Link>
        ) : null}
      </Cluster>
    </nav>
  )
}

function Alerts() {
  const { open, resolved, total } = Route.useLoaderData()
  return (
    <Stack gap="xl">
      <Stack as="section" gap="md" labelledBy="open-alerts-heading">
        <header className="owner-page-title">
          <Heading level={1} id="open-alerts-heading" kicker={`${total} open`}>
            Alerts
          </Heading>
          <Link
            to="/admin/notifications"
            className={buttonClassName({ variant: 'secondary', size: 'sm' })}
          >
            <Icon name="phone" /> Notifications
          </Link>
        </header>
        {total > open.length ? (
          <p role="status">
            Showing {open.length} of {total} open alerts, urgent first.
          </p>
        ) : null}
        <AlertPages position="top" />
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
        <AlertPages position="bottom" />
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
