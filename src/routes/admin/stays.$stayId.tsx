// The owner's stay page (product spec 3.7 "Stay detail", owner journey section 5): facts and statuses, open alerts,
// check-in and guests, the guest link, door codes, arrival and times, and erasure. Every action is a POST admin
// server function; destructive ones (replace link, revoke, new code, erase) ask first in an in-page dialog.
import { Link, createFileRoute } from '@tanstack/react-router'
import { getStayPage } from '#/server/admin/stays'
import { EmptyState, Heading, buttonClassName } from '#/ui'
import { ArrivalSection } from './-stay/ArrivalSection'
import { CodesSection } from './-stay/CodesSection'
import { EraseSection } from './-stay/EraseSection'
import { GuestsSection } from './-stay/GuestsSection'
import { LinkSection } from './-stay/LinkSection'
import { StayAlerts } from './-stay/StayAlerts'
import { StayFacts } from './-stay/StayFacts'
import { StayPills } from './-stay/StayPills'
import { StayProblems } from './-stay/StayProblems'
import { stayDates } from './-stay/status-words'
import { AdminRouteError, AdminRoutePending } from './-shared/AdminFailure'

/** A "today" in no year, so the stay's dates always carry their year here. */
const WITH_YEAR = '0000-01-01'

export const Route = createFileRoute('/admin/stays/$stayId')({
  loader: ({ params }) => getStayPage({ data: { stayId: params.stayId } }),
  head: () => ({ meta: [{ title: 'Stay · admin' }] }),
  component: StayPage,
  errorComponent: AdminRouteError,
  pendingComponent: AdminRoutePending,
})

function BackLink() {
  return (
    <Link to="/admin" className="stay__back">
      ← All stays
    </Link>
  )
}

function StayPage() {
  const page = Route.useLoaderData()
  if (page.kind === 'not_found') {
    return (
      <section aria-labelledby="stay-missing">
        <EmptyState
          title={<span id="stay-missing">This stay is not here</span>}
          titleLevel={1}
          action={
            <Link
              to="/admin"
              className={buttonClassName({ variant: 'primary' })}
            >
              All stays
            </Link>
          }
        >
          It may have been removed, or the address is wrong.
        </EmptyState>
      </section>
    )
  }
  const { detail, defaults } = page
  const { stay } = detail
  return (
    <article className="stay" aria-labelledby="stay-heading">
      <header className="stay__head">
        <BackLink />
        <Heading level={1} id="stay-heading" kicker={`Stay #${stay.shortId}`}>
          {stay.apartmentCode ?? 'No apartment'} ·{' '}
          {stayDates(stay.arrivalOn, stay.departureOn, WITH_YEAR)}
        </Heading>
        <StayPills statuses={detail.statuses} showKind />
        <nav className="stay-jump" aria-label="Stay sections">
          <a href="#stay-guests">Guests</a>
          <a href="#stay-access">Door codes</a>
          <a href="#stay-link">Guest link</a>
          <a href="#stay-arrival">Arrival</a>
        </nav>
      </header>
      <StayAlerts alerts={detail.alerts} />
      <StayProblems problems={page.problems} today={WITH_YEAR} />
      <div className="stay__grid">
        <div className="stay__main">
          <div id="stay-guests">
            <GuestsSection detail={detail} />
          </div>
          <div id="stay-access">
            <CodesSection
              detail={detail}
              accessConfigured={page.accessConfigured}
            />
          </div>
        </div>
        <div className="stay__side">
          <StayFacts detail={detail} />
          <div id="stay-link">
            <LinkSection detail={detail} />
          </div>
          <div id="stay-arrival">
            <ArrivalSection detail={detail} defaults={defaults} />
          </div>
          <EraseSection stayId={stay.id} />
        </div>
      </div>
    </article>
  )
}
