import {
  Link,
  createFileRoute,
  useRouter,
  useRouterState,
} from '@tanstack/react-router'
import { useState } from 'react'
import * as z from 'zod/mini'
import type { StayListItem } from '#/server/admin/stays-work'
import { getAdminOverview, getStaysList } from '#/server/admin/stays'
import {
  EmptyState,
  Heading,
  Icon,
  Text,
  VisuallyHidden,
  buttonClassName,
  formatDay,
  formatSofiaDateTime,
} from '#/ui'
import { AttentionList } from './-stay/AttentionList'
import { StayPills } from './-stay/StayPills'
import { Agenda } from './-stay/WeekView'
import { departureConflict, leaving, matchesStay } from './-stay/agenda'
import { STAY_STATUS_WORDS, stayDates } from './-stay/status-words'
import { AdminRouteError, AdminRoutePending } from './-shared/AdminFailure'

const searchSchema = z.object({
  show: z.catch(z.optional(z.enum(['current', 'past'])), undefined),
  page: z.optional(z.catch(z.int().check(z.gte(1)), 1)),
})

export const Route = createFileRoute('/admin/')({
  validateSearch: searchSchema,
  loaderDeps: ({ search }) => ({
    show: search.show ?? 'current',
    page: search.show === 'past' ? (search.page ?? 1) : 1,
  }),
  loader: async ({ deps }) => {
    const [list, overview] = await Promise.all([
      getStaysList({ data: deps }),
      getAdminOverview(),
    ])
    return { list, overview }
  },
  head: () => ({ meta: [{ title: 'Stays · Expo Host' }] }),
  component: StaysPage,
  errorComponent: AdminRouteError,
  pendingComponent: AdminRoutePending,
})

function StaysPage() {
  const { list, overview } = Route.useLoaderData()
  const isPast = list.filter === 'past'
  const router = useRouter()
  const refreshing = useRouterState({ select: (state) => state.isLoading })
  return (
    <section className="stays" aria-labelledby="stays-heading">
      <header className="stays__head">
        <Heading
          level={1}
          id="stays-heading"
          kicker={formatDay(list.today, 'en', { withYear: true })}
        >
          Stays
        </Heading>
        <div className="stays-controls">
          <nav aria-label="Which stays" className="stays__filter">
            <Link
              to="/admin"
              search={{ show: undefined }}
              className="stays__filter-link"
              activeOptions={{ exact: true, explicitUndefined: true }}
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
          <button
            className="owner-refresh"
            aria-label="Refresh stays"
            title="Refresh stays"
            type="button"
            disabled={refreshing}
            onClick={() => void router.invalidate()}
          >
            <Icon name="refresh" />
          </button>
        </div>
      </header>
      {list.needsAttention.length ? (
        <AttentionList stays={list.needsAttention} today={list.today} />
      ) : null}
      {!isPast ? (
        <Agenda
          key={list.today}
          today={list.today}
          codes={list.apartmentCodes}
          stays={list.stays}
        />
      ) : null}
      <Bookings key={list.filter} />
      <details className="stays__foot">
        <summary>Account and Beds24 activity</summary>
        <Text size="sm" tone="soft">
          Signed in as {overview.ownerEmail}. Beds24 recorded{' '}
          {overview.webhookEvents} webhooks in the last 30 days
          {overview.lastWebhookAt
            ? ', most recently ' +
              formatSofiaDateTime(new Date(overview.lastWebhookAt), 'en')
            : ''}
          .
        </Text>
      </details>
    </section>
  )
}

function PastPages({ position }: { readonly position: 'top' | 'bottom' }) {
  const {
    list: { page, pages },
  } = Route.useLoaderData()
  if (pages < 2) return null
  const button = buttonClassName({ variant: 'secondary', size: 'sm' })
  return (
    <nav
      className="past-pages"
      aria-label={
        position === 'top' ? 'Past stay pages' : 'More past stay pages'
      }
    >
      <Text size="sm" tone="soft">
        Page {page} of {pages}.
        {position === 'top' ? ' Search and filters apply to this page.' : ''}
      </Text>
      <div>
        {page > 1 ? (
          <Link
            className={button}
            to="/admin"
            search={{ show: 'past', page: page === 2 ? undefined : page - 1 }}
            hash="stays-table-heading"
          >
            Newer stays
          </Link>
        ) : null}
        {page < pages ? (
          <Link
            className={button}
            to="/admin"
            search={{ show: 'past', page: page + 1 }}
            hash="stays-table-heading"
          >
            Older stays
          </Link>
        ) : null}
      </div>
    </nav>
  )
}

function Bookings() {
  const { list } = Route.useLoaderData()
  const isPast = list.filter === 'past'
  const [query, search] = useState('')
  const [room, filter] = useState('')
  const rows = list.stays.filter((stay) => matchesStay(stay, room, query))
  return (
    <section aria-labelledby="stays-table-heading" className="reservations">
      <div className="reservations__head">
        <Heading level={2} size="md" id="stays-table-heading">
          {isPast ? 'Past stays' : 'Reservations'}
        </Heading>
        <span className="result-count" aria-live="polite">
          {rows.length}
          <VisuallyHidden> stays</VisuallyHidden>
        </span>
        {list.stays.length ? (
          <div className="booking-filters">
            <div className="booking-search">
              <Icon name="search" />
              <input
                type="search"
                aria-label="Search stays"
                placeholder="Guest, room or ID"
                autoComplete="off"
                value={query}
                onChange={(event) => search(event.target.value)}
              />
            </div>
            <select
              aria-label="Apartment"
              value={room}
              onChange={(event) => filter(event.target.value)}
            >
              <option value="">All rooms</option>
              {list.apartmentCodes.map((code) => (
                <option key={code}>{code}</option>
              ))}
            </select>
          </div>
        ) : null}
      </div>
      <PastPages position="top" />
      {!list.stays.length ? (
        <EmptyState title={isPast ? 'No past stays' : 'No stays ahead'}>
          {isPast
            ? 'Stays show here once they have checked out.'
            : 'New bookings from Beds24 show here within minutes.'}
        </EmptyState>
      ) : rows.length ? (
        <ul className="booking-list" aria-label="Reservations">
          {rows.map((stay) => (
            <Booking key={stay.id} stay={stay} today={list.today} />
          ))}
        </ul>
      ) : (
        <div className="booking-none">
          <p role="status">
            {list.pages > 1
              ? 'No matches on this page.'
              : 'No stays match your filters.'}
          </p>
          <button
            type="button"
            onClick={() => {
              search('')
              filter('')
            }}
          >
            Clear filters
          </button>
        </div>
      )}
      {rows.length > 10 ? <PastPages position="bottom" /> : null}
    </section>
  )
}

const channels: Readonly<Record<string, string>> = {
  airbnb: 'Airbnb',
  booking: 'Booking.com',
  direct: 'Direct',
  vrbo: 'Vrbo',
  other: 'Other',
}
function Booking({
  stay,
  today,
}: {
  readonly stay: StayListItem
  readonly today: string
}) {
  const conflict = departureConflict(stay)
  const attention = conflict || stay.statuses.attention.length > 0
  const flag = stay.noShow
    ? 'Did not arrive'
    : stay.status !== 'confirmed'
      ? STAY_STATUS_WORDS[stay.status]
      : conflict
        ? 'Review early departure'
        : stay.leftEarlyOn
          ? 'Left early'
          : undefined
  return (
    <li>
      <Link
        to="/admin/stays/$stayId"
        params={{ stayId: stay.id }}
        className="booking"
        data-attention={attention || undefined}
      >
        <span className="booking__room" data-room={stay.apartmentCode}>
          {stay.apartmentCode ?? 'TBD'}
        </span>
        <span className="booking__guest">
          <strong>{stay.leadName ?? 'Stay #' + stay.shortId}</strong>
          <span>
            {channels[stay.channel] ?? stay.channel}
            {stay.leadName ? ' · #' + stay.shortId : ''}
            {!stay.apartmentCode ? ' · No apartment' : ''}
          </span>
        </span>
        <span className="booking__dates">
          <strong>{stayDates(stay.arrivalOn, leaving(stay), today)}</strong>
          <span>
            <Icon name="person" />
            {stay.guests.confirmed}/{stay.guests.booked} confirmed
          </span>
        </span>
        <span className="booking__end">
          {attention ? (
            <span className="booking__warn">
              <Icon name="flag" />
              <span>Needs attention</span>
            </span>
          ) : null}
          <Icon name="next" />
        </span>
        <div className="booking__checks">
          {flag ? <strong>{flag}</strong> : null}
          <StayPills statuses={stay.statuses} />
        </div>
      </Link>
    </li>
  )
}
