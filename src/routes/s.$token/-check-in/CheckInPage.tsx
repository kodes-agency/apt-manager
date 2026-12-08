// The online check-in page (product spec 3.2): the lead guest's card, other guests, house rules, the privacy notice
// and a review, then "complete". Once submitted, only names and a "complete" mark show (spec 3.1, 3.2); the other
// guests can still be added through the link. The container holds the form view and re-reads it after each change.
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import {
  Button,
  Cluster,
  Heading,
  Lede,
  Notice,
  Stack,
  Stepper,
  Text,
  formatDay,
  useLocale,
  useT,
} from '#/ui'
import { getCheckInForm } from '#/server/guest/check-in'
import type { CheckInFormView } from '#/server/guest/check-in'
import type { Locale } from '#/ui'
import { GuestLink } from '../-guest/guest-link'
import { DraftCard } from './DraftCard'
import { GuestsSection } from './GuestsSection'
import { PrivacyNotice } from './PrivacyNotice'
import { PrivacyStep } from './PrivacyStep'
import { ReviewStep } from './ReviewStep'
import { RulesStep } from './RulesStep'
import { displayName } from './form-model'
import { bookedParty, checkInMessages } from './messages'

interface CheckInPageProps {
  readonly token: string
  /** The guest's language choice from the address, kept on links to the other guest pages. */
  readonly lang: Locale | undefined
  readonly initial: CheckInFormView
}

const STEP_IDS = ['you', 'guests', 'rules', 'privacy', 'review'] as const
type StepId = (typeof STEP_IDS)[number]
const LAST_STEP = STEP_IDS.length - 1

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

export function CheckInPage({ token, lang, initial }: CheckInPageProps) {
  const t = useT(checkInMessages)
  const locale = useLocale()
  const [form, setForm] = useState(initial)
  const [isUnavailable, setIsUnavailable] = useState(false)
  const lead = form.checkIn.guests.find(
    (guest) => guest.isLead && !guest.purged,
  )
  const [step, setStep] = useState(lead?.status === 'confirmed' ? 1 : 0)
  const stepHeading = useRef<HTMLDivElement>(null)
  const isFirstRender = useRef(true)

  const refresh = useCallback(async () => {
    try {
      const outcome = await getCheckInForm({ data: { token } })
      if (outcome.kind === 'ok') setForm(outcome.form)
      else setIsUnavailable(true)
    } catch {
      // The page keeps what it has; the next action reports the problem.
    }
  }, [token])
  const onUnavailable = useCallback(() => setIsUnavailable(true), [])

  // After a step change, keyboard and screen reader users land on the new step's heading.
  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false
      return
    }
    stepHeading.current?.focus()
  }, [step])

  if (isUnavailable) return <UnavailableView />

  const isComplete = form.checkIn.status === 'completed'
  const next = () => setStep((current) => Math.min(current + 1, LAST_STEP))
  const back = () => setStep((current) => Math.max(current - 1, 0))
  const stepProps = { token, form, refresh, onUnavailable }

  const intro = (
    <>
      <Heading level={1} kicker={t('kicker')}>
        {t('pageTitle')}
      </Heading>
      <Lede>
        {t('stayDates', {
          arrival: formatDay(form.stay.arrivalOn, locale),
          departure: formatDay(form.stay.departureOn, locale),
        })}
        {' · '}
        {t('bookedGuests', {
          party: bookedParty(t, form.stay.numAdult, form.stay.numChild),
        })}
      </Lede>
    </>
  )

  if (isComplete) {
    return (
      <Stack gap="lg">
        {intro}
        <Notice tone="success" title={t('doneTitle')}>
          {t('doneBody')}
        </Notice>
        <Stack gap="md" as="section" labelledBy="done-guests">
          <Heading level={2} id="done-guests" size="md">
            {t('doneGuests')}
          </Heading>
          <GuestsSection {...stepProps} />
        </Stack>
        <Cluster>
          <GuestLink
            to="/s/$token"
            token={token}
            lang={lang}
            look={{ variant: 'secondary' }}
          >
            {t('doneToStay')}
          </GuestLink>
        </Cluster>
      </Stack>
    )
  }

  const titles: Record<StepId, string> = {
    you: t('leadTitle'),
    guests: t('guestsTitle'),
    rules: t('rulesTitle'),
    privacy: t('othersToldTitle'),
    review: t('reviewTitle'),
  }
  const labels: Record<StepId, string> = {
    you: t('stepYou'),
    guests: t('stepGuests'),
    rules: t('stepRules'),
    privacy: t('stepPrivacy'),
    review: t('stepReview'),
  }
  const current = STEP_IDS[step] ?? 'you'

  let body: ReactNode
  switch (current) {
    case 'you':
      body = (
        <LeadStep
          {...stepProps}
          lead={lead}
          onSaved={() => void refresh().then(next)}
          onNext={next}
        />
      )
      break
    case 'guests':
      body = (
        <Stack gap="lg">
          <Text>{t('guestsLede')}</Text>
          <GuestsSection {...stepProps} />
          <Cluster gap="sm">
            <Button variant="quiet" onClick={back}>
              {t('back')}
            </Button>
            <Button variant="primary" onClick={next}>
              {t('continue')}
            </Button>
          </Cluster>
        </Stack>
      )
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
    <Stack gap="lg">
      {intro}
      <Stepper
        label={t('stepsLabel')}
        current={step}
        steps={STEP_IDS.map((id) => ({ id, label: labels[id] }))}
      />
      <section aria-labelledby="check-in-step-heading">
        <Stack gap="lg">
          <div
            ref={stepHeading}
            tabIndex={-1}
            className="check-in-step-heading"
          >
            <Heading level={2} size="lg" id="check-in-step-heading">
              {titles[current]}
            </Heading>
          </div>
          {body}
        </Stack>
      </section>
    </Stack>
  )
}

interface LeadStepProps {
  readonly token: string
  readonly form: CheckInFormView
  readonly lead: CheckInFormView['checkIn']['guests'][number] | undefined
  readonly onSaved: () => void
  readonly onNext: () => void
  readonly onUnavailable: () => void
}

/**
 * The lead guest's own card, with the privacy notice above its first field (GDPR Art. 13: before any ID data is
 * typed); once saved, a short note (saved details are never shown again).
 */
function LeadStep({
  token,
  form,
  lead,
  onSaved,
  onNext,
  onUnavailable,
}: LeadStepProps) {
  const t = useT(checkInMessages)
  if (lead?.status === 'confirmed') {
    const name = displayName(lead.names)
    return (
      <Stack gap="lg">
        <Notice tone="success" title={t('leadSaved')}>
          {name === null ? null : <p>{t('leadSavedFor', { name })}</p>}
          <p>{t('savedNoCorrections')}</p>
        </Notice>
        <Cluster>
          <Button variant="primary" onClick={onNext}>
            {t('continue')}
          </Button>
        </Cluster>
      </Stack>
    )
  }
  return (
    <Stack gap="lg">
      <PrivacyNotice />
      <Text>{t('leadLede')}</Text>
      <DraftCard
        token={token}
        form={form}
        isLead
        guestId={lead?.id ?? null}
        onConfirmed={onSaved}
        onUnavailable={onUnavailable}
      />
    </Stack>
  )
}
