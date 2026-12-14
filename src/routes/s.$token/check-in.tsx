// /s/$token/check-in: the online check-in form (product spec 3.2). The data comes from this page's own server
// functions (src/server/guest/check-in.ts), not from the guest layout. A link that cannot be used shows one generic
// page, whatever the reason. The layout has opened the link already: a dead link stops there and this loader makes no
// call of its own, so one page load counts as one failure for the limiter (decision 121), as on the other pages.
import { useCallback } from 'react'
import {
  createFileRoute,
  useRouter,
  useRouterState,
} from '@tanstack/react-router'
import * as z from 'zod/mini'
import { getCheckInForm } from '#/server/guest/check-in'
import type { FormOutcome } from '#/server/guest/check-in'
import { isLocale } from '#/ui'
import { CheckInPage, UnavailableView } from './-check-in/CheckInPage'
import {
  STEP_IDS,
  cameFromOf,
  cameFromState,
  stepNavigation,
} from './-check-in/check-in-steps'
import type { StepId, StepMove } from './-check-in/check-in-steps'
import { LicencesLink } from './-check-in/scanner/LicencesLink'
import { guestPageTitle } from './-guest/page-titles'
import './-check-in/check-in.css'

// zod/mini, not zod: this schema is in the bundle every page loads, and the mini build is a fraction of the size.
// The step is in the address so Back and a reload stay in check-in; an unknown one is dropped (the page then opens
// where a returning guest starts), and the page holds a known one back until the steps before it are done.
const searchSchema = z.object({
  lang: z.optional(z.string().check(z.maxLength(8))),
  step: z.catch(z.optional(z.enum(STEP_IDS)), undefined),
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
  const { lang, step } = Route.useSearch()
  const outcome = Route.useLoaderData()
  const navigate = Route.useNavigate()
  const router = useRouter()
  const cameFrom = useRouterState({
    select: (state) => cameFromOf(state.location.state),
  })
  // Each step is a history entry: the phone's Back button goes to the step before (check-in-steps.ts).
  const goToStep = useCallback(
    (move: StepMove, from: StepId, to: StepId) => {
      const plan = stepNavigation(move, from, to, cameFrom)
      if (plan.kind === 'history-back') {
        router.history.back()
        return
      }
      void navigate({
        search: (previous) => ({ ...previous, step: plan.to }),
        replace: plan.kind === 'replace',
        ...(plan.kind === 'push'
          ? { state: cameFromState(plan.cameFrom) }
          : {}),
      })
    },
    [cameFrom, navigate, router],
  )
  return outcome.kind === 'ok' ? (
    <>
      <CheckInPage
        token={token}
        lang={isLocale(lang) ? lang : undefined}
        initial={outcome.form}
        requestedStep={step}
        onStep={goToStep}
      />
      <LicencesLink />
    </>
  ) : (
    <UnavailableView />
  )
}
