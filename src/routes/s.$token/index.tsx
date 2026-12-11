// The guest home (/s/<token>): the stay's stage, the next step and the directions (src/flows/load-guest-home.ts).
import { createFileRoute } from '@tanstack/react-router'
import { getGuestHome } from '#/server/guest/home'
import type { GuestHomeAnswer } from '#/server/guest/home'
import { Stack } from '#/ui'
import { GuestUnavailable } from './-guest/GuestUnavailable'
import { HomePage } from './-guest/HomePage'
import { guestPageHead } from './-guest/page-titles'
import { ReportProblemLink } from './-guest/ReportProblemLink'
import { GuideShelf } from '../-guides/GuideShelf'

const UNAVAILABLE: GuestHomeAnswer = { kind: 'unavailable' }

export const Route = createFileRoute('/s/$token/')({
  loader: ({ context, params }) =>
    context.shell.kind === 'ok'
      ? getGuestHome({ data: { token: params.token } })
      : UNAVAILABLE,
  head: ({ match }) => guestPageHead('home', match.context.shell),
  component: GuestHomeRoute,
})

function GuestHomeRoute() {
  const { token } = Route.useParams()
  const { lang } = Route.useSearch()
  const answer = Route.useLoaderData()
  if (answer.kind === 'unavailable') return <GuestUnavailable />
  return (
    <Stack gap="xl">
      <HomePage
        token={token}
        lang={lang}
        result={answer.result}
        houseRules={answer.houseRules}
        checkOutGuides={answer.guides.filter(
          (guide) => guide.category === 'check_out',
        )}
        canWrite={answer.canReportProblem}
      />
      {answer.canReportProblem ? (
        <ReportProblemLink token={token} lang={lang} />
      ) : null}
      <GuideShelf
        token={token}
        lang={lang}
        guides={answer.guides}
        checkInDone={
          answer.result.kind === 'home' && answer.result.home.checkInDone
        }
      />
    </Stack>
  )
}
