// The guest home (/s/<token>): the stay's stage, the next step and the directions (src/flows/load-guest-home.ts).
import { createFileRoute } from '@tanstack/react-router'
import { getGuestHome } from '#/server/guest/home'
import type { GuestHomeAnswer } from '#/server/guest/home'
import { GuestUnavailable } from './-guest/GuestUnavailable'
import { HomePage } from './-guest/HomePage'

const UNAVAILABLE: GuestHomeAnswer = { kind: 'unavailable' }

export const Route = createFileRoute('/s/$token/')({
  loader: ({ context, params }) =>
    context.shell.kind === 'ok'
      ? getGuestHome({ data: { token: params.token } })
      : UNAVAILABLE,
  component: GuestHomeRoute,
})

function GuestHomeRoute() {
  const { token } = Route.useParams()
  const { lang } = Route.useSearch()
  const answer = Route.useLoaderData()
  if (answer.kind === 'unavailable') return <GuestUnavailable />
  return <HomePage token={token} lang={lang} result={answer.result} />
}
