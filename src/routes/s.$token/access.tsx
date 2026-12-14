// The guest access page (/s/<token>/access): door code, entrance instructions, lockbox fallback and "Code not
// working?" (src/flows/load-guest-access.ts, src/flows/press-code-not-working.ts).
import { createFileRoute } from '@tanstack/react-router'
import { getGuestAccess } from '#/server/guest/access'
import type { GuestAccessAnswer } from '#/server/guest/access'
import { AccessPage } from './-guest/AccessPage'
import { Stack } from '#/ui'
import { GuestUnavailable } from './-guest/GuestUnavailable'
import { guestPageHead } from './-guest/page-titles'
import { ReportProblemLink } from './-guest/ReportProblemLink'

const UNAVAILABLE: GuestAccessAnswer = { kind: 'unavailable' }

export const Route = createFileRoute('/s/$token/access')({
  loader: ({ context, params }) =>
    context.shell.kind === 'ok'
      ? getGuestAccess({ data: { token: params.token } })
      : UNAVAILABLE,
  headers: ({ loaderData }) =>
    loaderData?.kind === 'ok'
      ? { 'x-access-until': String(loaderData.view.accessUntil.getTime()) }
      : undefined,
  head: ({ match }) => guestPageHead('access', match.context.shell),
  component: GuestAccessRoute,
})

function GuestAccessRoute() {
  const { token } = Route.useParams()
  const { lang } = Route.useSearch()
  const answer = Route.useLoaderData()
  if (answer.kind === 'unavailable') return <GuestUnavailable />
  return (
    <Stack gap="xl">
      <AccessPage token={token} lang={lang} view={answer.view} />
      {answer.view.canReportProblem ? (
        <ReportProblemLink token={token} lang={lang} />
      ) : null}
    </Stack>
  )
}
