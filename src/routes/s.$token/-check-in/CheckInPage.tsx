// The online check-in page (product spec 3.2): a "before you start" screen with the short privacy notice, the lead
// guest's card, other guests, house rules, the privacy notice and a review, then "complete". One short screen at a
// time: the title, booking and steps beside the step's card on a wide screen, above it on a phone, where the tab bar
// gives way to the step's own action at the bottom edge (check-in.css). Once submitted, only names and a "complete"
// mark show (spec 3.1, 3.2); the other guests can still be added through the link. The container holds the form
// view and re-reads it after each change (use-check-in-form.ts); the step is in the address (check-in-steps.ts).
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import {
  Button,
  Cluster,
  Heading,
  Icon,
  Lede,
  Stack,
  Stepper,
  Text,
  useT,
} from '#/ui'
import type { CheckInFormView } from '#/server/guest/check-in'
import type { Locale } from '#/ui'
import { GuestLink } from '../-guest/guest-link'
import { CheckInDone } from './CheckInDone'
import { CheckInBooking } from './CheckInIntro'
import { GuestsSection } from './GuestsSection'
import { LeadStep } from './LeadStep'
import { PrivacyStep } from './PrivacyStep'
import { ReviewStep } from './ReviewStep'
import { RulesStep } from './RulesStep'
import {
  LAST_STEP,
  STEP_IDS,
  progressOf,
  stepFromSearch,
} from './check-in-steps'
import type { Refreshed, StepId, StepMove } from './check-in-steps'
import { checkInMessages } from './messages'
import type { CheckInT } from './messages'
import { useCheckInForm } from './use-check-in-form'

interface CheckInPageProps {
  readonly token: string
  /** The guest's language choice from the address, kept on links to the other guest pages. */
  readonly lang: Locale | undefined
  readonly initial: CheckInFormView
  /** The step in the address; the page holds it back until the steps before it are done. */
  readonly requestedStep: StepId | undefined
  /** Moves from the shown step to another (check-in-steps.ts: forward, the page's Back, or settling the address). */
  readonly onStep: (move: StepMove, from: StepId, to: StepId) => void
}

/** The page for a link that cannot be used: one generic text for every reason (decision 119). */
export function UnavailableView() {
  const t = useT(checkInMessages)
  return (
    <Stack gap="md">
      <Heading level={1}>{t('unavailableTitle')}</Heading>
      <Lede>{t('unavailableText')}</Lede>
    </Stack>
  )
}

function stepTitles(t: CheckInT, isAtStart: boolean): Record<StepId, string> {
  return {
    you: isAtStart ? t('startTitle') : t('leadTitle'),
    guests: t('guestsTitle'),
    rules: t('rulesTitle'),
    privacy: t('othersToldTitle'),
    review: t('reviewTitle'),
  }
}

function stepLabels(t: CheckInT): Record<StepId, string> {
  return {
    you: t('stepYou'),
    guests: t('stepGuests'),
    rules: t('stepRules'),
    privacy: t('stepPrivacy'),
    review: t('stepReview'),
  }
}

interface StepProps {
  readonly token: string
  readonly form: CheckInFormView
  readonly refresh: () => Promise<Refreshed>
  readonly onUnavailable: () => void
}

/** The other guests' step: the list, then on to the house rules. */
function GuestsStep({
  onBack,
  onNext,
  ...stepProps
}: StepProps & { readonly onBack: () => void; readonly onNext: () => void }) {
  const t = useT(checkInMessages)
  return (
    <Stack gap="lg">
      <Text>{t('guestsLede')}</Text>
      <GuestsSection {...stepProps} />
      <Cluster gap="sm" className="check-in-actions">
        <Button variant="quiet" onClick={onBack}>
          {t('back')}
        </Button>
        <Button variant="primary" onClick={onNext}>
          {t('continue')}
        </Button>
      </Cluster>
    </Stack>
  )
}

/** After a step change, keyboard and screen reader users land on the new step's heading. */
function useStepFocus(step: number, hasStarted: boolean) {
  const stepHeading = useRef<HTMLDivElement>(null)
  const isFirstRender = useRef(true)
  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false
      return
    }
    stepHeading.current?.focus()
  }, [step, hasStarted])
  return stepHeading
}

export function CheckInPage({
  token,
  lang,
  initial,
  requestedStep,
  onStep,
}: CheckInPageProps) {
  const t = useT(checkInMessages)
  const { form, isUnavailable, refresh, onUnavailable } = useCheckInForm(
    token,
    initial,
  )
  const lead = form.checkIn.guests.find(
    (guest) => guest.isLead && !guest.purged,
  )
  const step = stepFromSearch(requestedStep, progressOf(form))
  const [hasLeadRefreshFailed, setHasLeadRefreshFailed] = useState(false)
  // A guest who comes back to a draft goes straight to the card. The draft may have been started on another phone,
  // so this one may never have shown the first screen: the card then carries the short privacy notice itself
  // (GDPR Art. 13, before anything is typed here).
  const [isResumed] = useState(lead !== undefined)
  const [hasStarted, setHasStarted] = useState(isResumed)
  const stepHeading = useStepFocus(step, hasStarted)
  const current = STEP_IDS[step] ?? 'you'
  const isDone = isUnavailable || form.checkIn.status === 'completed'
  // The address names the step on screen (in place of its entry): an address with no step, or one held back, would
  // otherwise leave an entry that Back returns to showing the same screen.
  useEffect(() => {
    if (!isDone && requestedStep !== current) onStep('settle', current, current)
  }, [isDone, requestedStep, current, onStep])

  if (isUnavailable) return <UnavailableView />

  const stepProps = { token, form, refresh, onUnavailable }
  if (form.checkIn.status === 'completed')
    return <CheckInDone {...stepProps} lang={lang} />

  const next = () =>
    onStep('forward', current, STEP_IDS[Math.min(step + 1, LAST_STEP)] ?? 'you')
  const back = () =>
    onStep('back', current, STEP_IDS[Math.max(step - 1, 0)] ?? 'you')
  const onLeadSaved = async () => {
    const refreshed = await refresh()
    setHasLeadRefreshFailed(refreshed === 'failed')
    if (refreshed === 'ok') next()
  }

  const isAtStart = step === 0 && !hasStarted
  const labels = stepLabels(t)

  let body: ReactNode
  switch (current) {
    case 'you':
      body = (
        <LeadStep
          {...stepProps}
          lead={lead}
          hasStarted={hasStarted}
          isResumed={isResumed}
          onStart={() => setHasStarted(true)}
          hasRefreshFailed={hasLeadRefreshFailed}
          onSaved={() => void onLeadSaved()}
          onNext={next}
        />
      )
      break
    case 'guests':
      body = <GuestsStep {...stepProps} onBack={back} onNext={next} />
      break
    case 'rules':
      body = <RulesStep {...stepProps} onBack={back} onNext={next} />
      break
    case 'privacy':
      body = <PrivacyStep {...stepProps} onBack={back} onNext={next} />
      break
    case 'review':
      body = <ReviewStep {...stepProps} onBack={back} />
      break
  }

  return (
    <Stack gap="lg" className="check-in-flow">
      <div className="check-in-overview">
        <div className="check-in-title">
          <Heading
            level={1}
            size={isAtStart ? 'xl' : 'md'}
            kicker={t('kicker')}
          >
            {t('pageTitle')}
          </Heading>
          <GuestLink to="/s/$token" token={token} lang={lang}>
            <Icon name="close" />
            {t('exit')}
          </GuestLink>
        </div>
        {isAtStart ? <CheckInBooking stay={form.stay} /> : null}
        <Stepper
          label={t('stepsLabel')}
          current={step}
          steps={STEP_IDS.map((id) => ({ id, label: labels[id] }))}
        />
      </div>
      <section aria-labelledby="check-in-step-heading">
        <Stack gap="lg">
          <div
            ref={stepHeading}
            tabIndex={-1}
            className="check-in-step-heading"
          >
            <Heading level={2} size="lg" id="check-in-step-heading">
              {stepTitles(t, isAtStart)[current]}
            </Heading>
          </div>
          {body}
        </Stack>
      </section>
    </Stack>
  )
}
