// The guest home (/s/<token>): the stay's stage, the next step and the directions (src/flows/load-guest-home.ts).
// After check-in it also asks the phone to save the whole stay for offline use (-guest/stay-pages.ts, decision 169).
import { createFileRoute } from '@tanstack/react-router'
import { getGuestHome } from '#/server/guest/home'
import type { GuestHomeAnswer } from '#/server/guest/home'
import { Stack } from '#/ui'
import { GuestUnavailable } from './-guest/GuestUnavailable'
import { HomePage } from './-guest/HomePage'
import { useStaySave } from './-guest/offline-save'
import { guestPageHead } from './-guest/page-titles'
import { ReportProblemLink } from './-guest/ReportProblemLink'
import { stayPagesToSave } from './-guest/stay-pages'
import { GuideShelf } from '../-guides/GuideShelf'

const UNAVAILABLE: GuestHomeAnswer = { kind: 'unavailable' }

export const Route = createFileRoute('/s/$token/')({
  loader: ({ context, params }) =>
    context.shell.kind === 'ok'
      ? getGuestHome({ data: { token: params.token } })
      : UNAVAILABLE,
  // Like the access page, a saved Home contains the credentials in its loader data too.
  headers: ({ loaderData }) =>
    loaderData?.kind === 'ok' &&
    loaderData.result.kind === 'home' &&
    loaderData.result.home.wifi
      ? { 'x-wifi-until': String(loaderData.result.home.wifi.until) }
      : undefined,
  head: ({ match }) => guestPageHead('home', match.context.shell),
  component: GuestHomeRoute,
})

function GuestHomeRoute() {
  const { token } = Route.useParams()
  const { lang } = Route.useSearch()
  const answer = Route.useLoaderData()
  useStaySave(stayPages(token, answer))
  if (answer.kind === 'unavailable') return <GuestUnavailable />
  return (
    <Stack gap="lg">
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
      <GuideShelf
        token={token}
        lang={lang}
        guides={answer.guides}
        checkInDone={
          answer.result.kind === 'home' && answer.result.home.checkInDone
        }
      />
      {answer.canReportProblem ? (
        <ReportProblemLink token={token} lang={lang} />
      ) : null}
    </Stack>
  )
}

/** The stay's pages to keep on the phone, from what the home page loaded: none before check-in or for a notice. */
function stayPages(token: string, answer: GuestHomeAnswer): readonly string[] {
  if (answer.kind !== 'ok' || answer.result.kind !== 'home') return []
  const { home } = answer.result
  return stayPagesToSave({
    token,
    checkInDone: home.checkInDone,
    stage: home.stage,
    canReportProblem: answer.canReportProblem,
    guideSlugs: answer.guides.map((guide) => guide.slug),
  })
}
