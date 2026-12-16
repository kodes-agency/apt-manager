import {
  Link,
  createFileRoute,
  useRouter,
  useRouterState,
} from '@tanstack/react-router'
import { useState, useEffect } from 'react'
import { onOwnerInbox } from '#/pwa/owner-device'
import { getGuestActivity } from '#/server/admin/stays'
import { addDays, sofiaDateOf, sofiaTimeOf } from '#/shared/sofia-time'
import { Heading, EmptyState, Stack, Icon, Text, formatDay } from '#/ui'
import { AdminRouteError, AdminRoutePending } from './-shared/AdminFailure'

export const Route = createFileRoute('/admin/activity')({
  loader: () => getGuestActivity(),
  head: () => ({ meta: [{ title: 'Guest activity · Expo Host' }] }),
  component: GuestActivity,
  errorComponent: AdminRouteError,
  pendingComponent: AdminRoutePending,
})

type Event = Awaited<ReturnType<typeof getGuestActivity>>['events'][number]
const options = {
  all: 'All',
  opened: 'Link opens',
  completed: 'Check-ins',
} as const
const labels = {
  opened: 'Check-in link opened',
  completed: 'Check-in completed',
} as const

function daysOf(events: readonly Event[]) {
  const groups = new Map<string, Event[]>()
  for (const event of events) {
    const day = sofiaDateOf(new Date(event.at))
    const group = groups.get(day)
    if (group) group.push(event)
    else groups.set(day, [event])
  }
  return Array.from(groups)
}

function Day({
  day,
  today,
  events,
}: {
  readonly day: string
  readonly today: string
  readonly events: readonly Event[]
}) {
  const label =
    day === today
      ? 'Today'
      : day === addDays(today, -1)
        ? 'Yesterday'
        : formatDay(day, 'en')
  return (
    <section className="activity-day">
      <Heading level={2} size="md">
        {label}
      </Heading>
      <ol>
        {events.map((event) => (
          <li key={event.stayId + event.kind}>
            <Link to="/admin/stays/$stayId" params={{ stayId: event.stayId }}>
              <span className="activity-mark" data-kind={event.kind}>
                <Icon name={event.kind === 'opened' ? 'link' : 'check'} />
              </span>
              <span>
                <strong>{labels[event.kind]}</strong>
                <small>
                  {event.apartmentCode ?? 'Unassigned'} · #{event.shortId}
                </small>
              </span>
              <time dateTime={event.at}>{sofiaTimeOf(new Date(event.at))}</time>
              <Icon name="next" />
            </Link>
          </li>
        ))}
      </ol>
    </section>
  )
}

function GuestActivity() {
  const { events, today } = Route.useLoaderData()
  const [filter, choose] = useState<keyof typeof options>('all')
  useEffect(
    () =>
      onOwnerInbox((path) => {
        if (path === '/admin/activity') {
          choose('all')
          window.scrollTo(0, 0)
        }
      }),
    [],
  )
  const router = useRouter()
  const refreshing = useRouterState({ select: (state) => state.isLoading })
  const days = daysOf(
    events.filter((event) => filter === 'all' || filter === event.kind),
  )
  return (
    <Stack gap="lg">
      <header className="owner-page-title">
        <Heading level={1} kicker="Last 7 days · Sofia time">
          Guest activity
        </Heading>
        <button
          type="button"
          className="owner-refresh"
          aria-label="Refresh activity"
          disabled={refreshing}
          onClick={() => void router.invalidate()}
        >
          <Icon name="refresh" />
        </button>
      </header>
      <div className="activity-filter" role="group" aria-label="Show activity">
        {(['all', 'opened', 'completed'] as const).map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={value === filter}
            onClick={() => choose(value)}
          >
            {options[value]}
          </button>
        ))}
      </div>
      {days.length ? (
        days.map(([day, items]) => (
          <Day key={day} day={day} today={today} events={items} />
        ))
      ) : (
        <EmptyState
          title={
            filter === 'all' ? 'No recent activity' : 'No matching updates'
          }
          titleLevel={2}
        >
          First link opens and guest submissions appear here for seven days.
        </EmptyState>
      )}
      <Text size="sm" tone="soft">
        Only the first open of each link counts. An automatic link preview can
        also trigger it. Check-ins appear only when the app can verify the guest
        submitted the form.
      </Text>
    </Stack>
  )
}
