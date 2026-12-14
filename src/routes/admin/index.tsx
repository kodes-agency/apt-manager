// The stays list (product spec 3.7 "Upcoming stays"): current and upcoming stays by arrival with their four statuses,
// the "needs attention" list on top (pinned stays first), past stays behind a filter. The phase 0 webhook count sits
// small at the foot until P0.2 drops it. Data from admin server functions (adminAuth); nothing secret on the page.
import { Link, createFileRoute } from '@tanstack/react-router'
import * as z from 'zod/mini'
import type { StayListItem } from '#/server/admin/stays-work'
import { getAdminOverview, getStaysList } from '#/server/admin/stays'
import {
  DataTable,
  EmptyState,
  Heading,
  StatusPill,
  Text,
  formatDay,
  formatSofiaDateTime,
} from '#/ui'
import type { Column } from '#/ui'
import { AttentionList } from './-stay/AttentionList'
import { StayPills } from './-stay/StayPills'
import { STAY_STATUS_WORDS, stayDates } from './-stay/status-words'
import { AdminRouteError, AdminRoutePending } from './-shared/AdminFailure'

// zod/mini, not zod: this schema is in the bundle every page loads, and the mini build is a fraction of the size.
const searchSchema = z.object({
  show: z.catch(z.optional(z.enum(['current', 'past'])), undefined),
})

export const Route = createFileRoute('/admin/')({
  validateSearch: searchSchema,
  loaderDeps: ({ search }) => ({ show: search.show ?? 'current' }),
  loader: async ({ deps }) => {
    const [list, overview] = await Promise.all([
      getStaysList({ data: { show: deps.show } }),
      getAdminOverview(),
    ])
    return { list, overview }
  },
  head: () => ({ meta: [{ title: 'Stays · admin' }] }),
  component: StaysPage,
  errorComponent: AdminRouteError,
  pendingComponent: AdminRoutePending,
})

function StaysPage() {
  const { list, overview } = Route.useLoaderData()
  const isPast = list.filter === 'past'
  return (
    <section className="stays" aria-labelledby="stays-heading">
      <header className="stays__head">
        <Heading
          level={1}
          id="stays-heading"
          kicker={`Today, ${formatDay(list.today, 'en')}`}
        >
          Stays
        </Heading>
        <nav aria-label="Which stays" className="stays__filter">
          <Link
            to="/admin"
            search={{}}
            className="stays__filter-link"
            aria-current={isPast ? undefined : 'page'}
          >
            Current and upcoming
          </Link>
          <Link
            to="/admin"
            search={{ show: 'past' }}
            className="stays__filter-link"
            aria-current={isPast ? 'page' : undefined}
          >
            Past
          </Link>
        </nav>
      </header>

      {list.needsAttention.length > 0 ? (
        <AttentionList stays={list.needsAttention} today={list.today} />
      ) : null}

      <section aria-labelledby="stays-table-heading" className="stays__table">
        <Heading level={2} size="md" id="stays-table-heading">
          {isPast ? 'Past stays' : 'Current and upcoming'}
        </Heading>
        <DataTable
          caption={isPast ? 'Past stays, newest first' : 'Stays by arrival'}
          isCaptionHidden
          columns={columns(list.today)}
          rows={list.stays}
          getRowKey={(stay) => stay.id}
          empty={
            <EmptyState title={isPast ? 'No past stays' : 'No stays ahead'}>
              {isPast
                ? 'Stays show here once they have checked out.'
                : 'New bookings from Beds24 show here within minutes.'}
            </EmptyState>
          }
        />
      </section>

      <footer className="stays__foot">
        <Text size="sm" tone="soft">
          Signed in as {overview.ownerEmail}. Beds24 webhooks in the last 30
          days: {overview.webhookEvents}
          {overview.lastWebhookAt
            ? `, last ${formatSofiaDateTime(new Date(overview.lastWebhookAt), 'en')}`
            : ''}
          .
        </Text>
      </footer>
    </section>
  )
}

function columns(today: string): ReadonlyArray<Column<StayListItem>> {
  return [
    {
      id: 'stay',
      header: 'Stay',
      isRowHeader: true,
      cell: (stay) => <StayName stay={stay} today={today} />,
    },
    {
      id: 'guests',
      header: 'Guests',
      cell: (stay) => (
        <span className="stays__count">
          {stay.guests.confirmed}/{stay.guests.booked}
        </span>
      ),
    },
    {
      id: 'statuses',
      header: 'Status',
      cell: (stay) => <StayPills statuses={stay.statuses} />,
    },
    {
      id: 'attention',
      header: 'Attention',
      cell: (stay) =>
        stay.statuses.attention.length > 0 ? (
          <StatusPill kind="attention" />
        ) : (
          <span className="stays__quiet">None</span>
        ),
    },
  ]
}

function StayName({ stay, today }: { stay: StayListItem; today: string }) {
  return (
    <span className="stays__name">
      <Link
        to="/admin/stays/$stayId"
        params={{ stayId: stay.id }}
        className="stays__link"
      >
        {stayDates(stay.arrivalOn, stay.departureOn, today)}
      </Link>
      <span className="stays__meta">
        <span className="stays__apartment">
          {stay.apartmentCode ?? 'No apartment'}
        </span>
        <span>#{stay.shortId}</span>
        {stay.leadName ? <span>{stay.leadName}</span> : null}
        {stay.status === 'confirmed' ? null : (
          <span className="stays__flag">{STAY_STATUS_WORDS[stay.status]}</span>
        )}
        {stay.noShow ? (
          <span className="stays__flag">Did not arrive</span>
        ) : null}
      </span>
    </span>
  )
}
