// The online check-in page (product spec 3.2): a "before you start" screen with the short privacy notice, the lead
// guest's card, other guests, house rules, the privacy notice and a review, then "complete". One short screen at a
// time; on a phone the tab bar gives way to the step's own action at the bottom edge (check-in.css). Once submitted, only names and a "complete" mark show (spec 3.1, 3.2); the other
// guests can still be added through the link. The container holds the form view and re-reads it after each change.
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import {
  Button,
  Cluster,
  Heading,
  Icon,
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
  // A guest who comes back to a draft goes straight to the card. The draft may have been started on another phone,
  // so this one may never have shown the first screen: the card then carries the short privacy notice itself
  // (GDPR Art. 13, before anything is typed here).
  const [isResumed] = useState(lead !== undefined)
  const [hasStarted, setHasStarted] = useState(isResumed)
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
  }, [step, hasStarted])

  if (isUnavailable) return <UnavailableView />

  const isComplete = form.checkIn.status === 'completed'

  const next = () => setStep((current) => Math.min(current + 1, LAST_STEP))
  const back = () => setStep((current) => Math.max(current - 1, 0))
  const stepProps = { token, form, refresh, onUnavailable }

  const isAtStart = !isComplete && step === 0 && !hasStarted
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
    you: isAtStart ? t('startTitle') : t('leadTitle'),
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
          hasStarted={hasStarted}
          isResumed={isResumed}
          onStart={() => setHasStarted(true)}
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
          <Cluster gap="sm" className="check-in-actions">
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
    <Stack gap="lg" className="check-in-flow">
      <div className="check-in-exit">
        <GuestLink to="/s/$token" token={token} lang={lang}>
          {t('exit')}
        </GuestLink>
      </div>
      {isAtStart ? (
        intro
      ) : (
        <Heading level={1} size="md" kicker={t('kicker')}>
          {t('pageTitle')}
        </Heading>
      )}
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
  readonly hasStarted: boolean
  /** The draft was there when the page opened: the first screen was skipped, so the card shows the short notice. */
  readonly isResumed: boolean
  readonly onStart: () => void
  readonly onSaved: () => void
  readonly onNext: () => void
  readonly onUnavailable: () => void
}

/**
 * The lead guest's part: first a screen with what to have ready and the short privacy notice (GDPR Art. 13: shown
 * before any ID data is typed, with the full notice one tap away), then the card; once saved, a short note (saved
 * details are never shown again).
 */
function LeadStep({
  token,
  form,
  lead,
  hasStarted,
  isResumed,
  onStart,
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
        <Cluster className="check-in-actions">
          <Button variant="primary" onClick={onNext}>
            {t('continue')}
          </Button>
        </Cluster>
      </Stack>
    )
  }
  if (!hasStarted) {
    return (
      <Stack gap="lg">
        <ul className="check-in-needs">
          <li>
            <Icon name="id" />
            {t('needDocument')}
          </li>
          <li>
            <Icon name="info" />
            {t('needTime')}
          </li>
          <li>
            <Icon name="check" />
            {t('needSaved')}
          </li>
        </ul>
        <PrivacyNotice />
        <Cluster className="check-in-actions">
          <Button variant="primary" size="lg" onClick={onStart}>
            {t('start')}
          </Button>
        </Cluster>
      </Stack>
    )
  }
  return (
    <Stack gap="lg">
      <Text>{t('leadLede')}</Text>
      {isResumed ? <PrivacyNotice /> : null}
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
