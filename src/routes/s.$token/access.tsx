// The guest access page (/s/<token>/access): door code, entrance instructions, lockbox fallback and "Code not
// working?" (src/flows/load-guest-access.ts, src/flows/press-code-not-working.ts).
import { createFileRoute } from '@tanstack/react-router'
import { useCallback, useState } from 'react'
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
      ? {
          ...(loaderData.view.arrival
            ? { 'x-arrival-assignment': loaderData.view.arrival.assignment }
            : {}),
          'x-access-until': String(
            Math.min(
              loaderData.view.accessUntil.getTime(),
              loaderData.view.arrival?.until ?? Infinity,
            ),
          ),
        }
      : undefined,
  head: ({ match }) => guestPageHead('access', match.context.shell),
  component: GuestAccessRoute,
})

function GuestAccessRoute() {
  const { token } = Route.useParams()
  const { lang } = Route.useSearch()
  const loaded = Route.useLoaderData()
  // Only supersede the exact load this read was for. Navigation and later loads take precedence.
  const [refresh, setRefresh] = useState<{
    source: GuestAccessAnswer
    answer: GuestAccessAnswer
  } | null>(null)
  const answer = refresh?.source === loaded ? refresh.answer : loaded
  // A transport failure here must leave the acknowledged report and night contact on screen.
  // A refusal from the server still replaces the entire access view.
  const refreshAccess = useCallback(
    async (signal: AbortSignal) => {
      const updated = await getGuestAccess({ data: { token }, signal })
      if (!signal.aborted) setRefresh({ source: loaded, answer: updated })
    },
    [loaded, token],
  )
  if (answer.kind === 'unavailable') return <GuestUnavailable />
  return (
    <Stack gap="xl">
      <AccessPage
        key={token}
        token={token}
        lang={lang}
        view={answer.view}
        refreshAccess={refreshAccess}
      />
      {answer.view.canReportProblem ? (
        <ReportProblemLink token={token} lang={lang} />
      ) : null}
    </Stack>
  )
}
