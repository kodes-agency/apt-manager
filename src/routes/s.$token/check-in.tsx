// /s/$token/check-in: the online check-in form (product spec 3.2). The data comes from this page's own server
// functions (src/server/guest/check-in.ts), not from the guest layout. A link that cannot be used shows one generic
// page, whatever the reason. The layout has opened the link already: a dead link stops there and this loader makes no
// call of its own, so one page load counts as one failure for the limiter (decision 121), as on the other pages.
import { createFileRoute } from '@tanstack/react-router'
import * as z from 'zod/mini'
import { getCheckInForm } from '#/server/guest/check-in'
import type { FormOutcome } from '#/server/guest/check-in'
import { isLocale } from '#/ui'
import { CheckInPage, UnavailableView } from './-check-in/CheckInPage'
import { LicencesLink } from './-check-in/scanner/LicencesLink'
import { guestPageTitle } from './-guest/page-titles'
import './-check-in/check-in.css'

// zod/mini, not zod: this schema is in the bundle every page loads, and the mini build is a fraction of the size.
const searchSchema = z.object({
  lang: z.optional(z.string().check(z.maxLength(8))),
})
const UNAVAILABLE: FormOutcome = { kind: 'unavailable' }

export const Route = createFileRoute('/s/$token/check-in')({
  validateSearch: searchSchema,
  loaderDeps: ({ search }) => ({ lang: search.lang }),
  loader: ({ context, params, deps }) =>
    context.shell.kind === 'ok'
      ? getCheckInForm({
          data: {
            token: params.token,
            ...(deps.lang === undefined ? {} : { lang: deps.lang }),
          },
        })
      : UNAVAILABLE,
  head: ({ match }) => ({
    meta: [
      { title: guestPageTitle('checkIn', match.context.shell) },
      { name: 'robots', content: 'noindex' },
    ],
  }),
  component: CheckIn,
})

function CheckIn() {
  const { token } = Route.useParams()
  const { lang } = Route.useSearch()
  const outcome = Route.useLoaderData()
  return outcome.kind === 'ok' ? (
    <>
      <CheckInPage
        token={token}
        lang={isLocale(lang) ? lang : undefined}
        initial={outcome.form}
      />
      <LicencesLink />
    </>
  ) : (
    <UnavailableView />
  )
}
