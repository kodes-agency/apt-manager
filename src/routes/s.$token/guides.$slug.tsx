// One guide of the stay (/s/<token>/guides/<slug>), in the welcome-book design (src/routes/-guides/). The page saves
// itself on the phone, like home and access (public/sw.js), so a guide opened once reads without a connection; after
// check-in the home page has saved every open guide already (decision 169), and the line under the guide says so.
import { createFileRoute } from '@tanstack/react-router'
import { blockPhotoIds } from '#/modules/guides'
import { FinishArrival } from './-guest/Arrival'
import { useWindowEnded } from './-guest/use-window-ended'
import type { OfflineSaveResult } from '#/pwa/save-for-offline'
import { getGuestGuide } from '#/server/guest/guides'
import type { GuestGuideAnswer } from '#/server/guest/guides'
import { Heading, Notice, Stack, useT } from '#/ui'
import type { Locale } from '#/ui'
import { guideMessages } from '../-guides/guide-messages'
import { GuideView } from '../-guides/GuideView'
import { GuestLink } from './-guest/guest-link'
import { GuestUnavailable } from './-guest/GuestUnavailable'
import { useOfflineSave } from './-guest/offline-save'
import { guestPageHead } from './-guest/page-titles'

const UNAVAILABLE: GuestGuideAnswer = { kind: 'unavailable' }

export const Route = createFileRoute('/s/$token/guides/$slug')({
  loader: ({ context, params }) =>
    context.shell.kind === 'ok'
      ? getGuestGuide({ data: { token: params.token, slug: params.slug } })
      : UNAVAILABLE,
  headers: ({ loaderData }) =>
    loaderData?.kind === 'ok'
      ? {
          ...(loaderData.guide.arrival
            ? { 'x-arrival-assignment': loaderData.guide.arrival.assignment }
            : {}),
          'x-guide-until': String(loaderData.guide.until),
          'x-guide-photos': [
            ...new Set(
              loaderData.guide.blocks.flatMap(({ block }) =>
                blockPhotoIds(block),
              ),
            ),
          ].join(','),
        }
      : undefined,
  head: ({ match }) => guestPageHead('guide', match.context.shell),
  component: GuestGuideRoute,
})

function GuestGuideRoute() {
  const { token } = Route.useParams()
  const { lang } = Route.useSearch()
  const answer = Route.useLoaderData()
  if (answer.kind === 'unavailable') return <GuestUnavailable />
  return (
    <Stack gap="xl">
      {answer.kind === 'ok' ? <SavedGuide guide={answer.guide} /> : <NotOpen />}
      <BackHome token={token} lang={lang} />
    </Stack>
  )
}

function SavedGuide({
  guide,
}: {
  readonly guide: Extract<GuestGuideAnswer, { kind: 'ok' }>['guide']
}) {
  const t = useT(guideMessages)
  const saved = useOfflineSave()
  const { token } = Route.useParams()
  const { lang } = Route.useSearch()
  const expired = useWindowEnded(guide.until, guide.serverNow)
  if (expired) return <NotOpen />
  const line = savedLine(saved)
  return (
    <Stack gap="lg">
      <GuideView
        guide={guide}
        photoUrl={(id) => `/s/${token}/photos/${guide.slug}/${id}`}
      />
      {guide.arrival ? (
        <FinishArrival
          slug={guide.slug}
          arrival={guide.arrival}
          token={token}
          lang={lang}
        />
      ) : null}
      <p className="guide-saved" role="status">
        {line === null ? '' : t(line)}
      </p>
    </Stack>
  )
}

/** After check-in the whole stay is saved, so the line says so; before it, only this guide is. */
function savedLine(
  saved: OfflineSaveResult | null,
): 'staySavedOffline' | 'savedOffline' | 'incompleteOffline' | null {
  if (saved === 'failed') return 'incompleteOffline'
  if (saved === 'stay-saved') return 'staySavedOffline'
  return saved === 'saved' || saved === 'offline-copy' ? 'savedOffline' : null
}

function NotOpen() {
  const t = useT(guideMessages)
  return (
    <Stack gap="md">
      <Heading level={1}>{t('notFoundTitle')}</Heading>
      <Notice tone="info" announce="none">
        {t('notFoundText')}
      </Notice>
    </Stack>
  )
}

function BackHome({
  token,
  lang,
}: {
  readonly token: string
  readonly lang: Locale | undefined
}) {
  const t = useT(guideMessages)
  return (
    <p>
      <GuestLink
        to="/s/$token"
        token={token}
        lang={lang}
        look={{ variant: 'quiet' }}
      >
        ← {t('backHome')}
      </GuestLink>
    </p>
  )
}
