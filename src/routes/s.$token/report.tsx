// The guest's problem report page (/s/<token>/report): the form, the phone's outbox and this stay's reports
// (src/flows/report-problem.ts, src/pwa/problem-outbox.ts).
import { createFileRoute } from '@tanstack/react-router'
import { getGuestProblems } from '#/server/guest/problems'
import type { GuestProblemsAnswer } from '#/server/guest/problems'
import { GuestUnavailable } from './-guest/GuestUnavailable'
import { guestPageHead } from './-guest/page-titles'
import { ReportPage } from './-guest/ReportPage'

const UNAVAILABLE: GuestProblemsAnswer = { kind: 'unavailable' }

export const Route = createFileRoute('/s/$token/report')({
  loader: ({ context, params }) =>
    context.shell.kind === 'ok'
      ? getGuestProblems({ data: { token: params.token } })
      : UNAVAILABLE,
  head: ({ match }) => guestPageHead('report', match.context.shell),
  component: GuestReportRoute,
})

function GuestReportRoute() {
  const { token } = Route.useParams()
  const { lang } = Route.useSearch()
  const answer = Route.useLoaderData()
  if (answer.kind === 'unavailable') return <GuestUnavailable />
  return <ReportPage token={token} lang={lang} view={answer.view} />
}
