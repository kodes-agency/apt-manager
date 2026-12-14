// The review before submitting: what is done and what is still to do, and the submit button. Names only (spec 3.2).
import { useState } from 'react'
import {
  Button,
  Cluster,
  FactList,
  Notice,
  Stack,
  StatusPill,
  Text,
  useT,
} from '#/ui'
import { submitCheckInForm } from '#/server/guest/check-in'
import type { CheckInFormView } from '#/server/guest/check-in'
import { displayName } from './form-model'
import { checkInMessages } from './messages'
import type { Refreshed } from './check-in-steps'

interface ReviewStepProps {
  readonly token: string
  readonly form: CheckInFormView
  readonly refresh: () => Promise<Refreshed>
  readonly onUnavailable: () => void
  readonly onBack: () => void
}

type Blocker =
  | 'lead_guest_not_confirmed'
  | 'house_rules_not_accepted'
  | 'house_rules_outdated'

export function ReviewStep({
  token,
  form,
  refresh,
  onUnavailable,
  onBack,
}: ReviewStepProps) {
  const t = useT(checkInMessages)
  const [isBusy, setIsBusy] = useState(false)
  const [blockers, setBlockers] = useState<readonly Blocker[]>([])
  const [hasFailed, setHasFailed] = useState(false)
  const [wasBusy, setWasBusy] = useState(false)
  const { guests, counts } = form.checkIn
  const lead = guests.find(
    (guest) => guest.isLead && guest.status === 'confirmed',
  )
  const rules = form.houseRules
  const rulesDone =
    rules === null || form.checkIn.houseRulesAcceptedVersion === rules.version

  const done = (
    <StatusPill kind="checkIn" tone="done">
      {t('reviewDone')}
    </StatusPill>
  )
  const todo = (
    <StatusPill kind="checkIn" tone="progress">
      {t('reviewTodo')}
    </StatusPill>
  )

  async function submit() {
    setIsBusy(true)
    setHasFailed(false)
    setWasBusy(false)
    setBlockers([])
    try {
      const outcome = await submitCheckInForm({ data: { token } })
      if (outcome.kind === 'unavailable') return onUnavailable()
      if (outcome.kind === 'busy') return setWasBusy(true)
      if (outcome.kind === 'refused') {
        setBlockers(outcome.blockers ?? [])
        return setHasFailed(outcome.reason !== 'blocked')
      }
      // The check-in is complete on the server: if the page cannot read it back, a reload shows it rather than
      // leaving the guest on this step with no answer.
      if ((await refresh()) === 'failed') window.location.reload()
    } catch {
      setHasFailed(true)
    } finally {
      setIsBusy(false)
    }
  }

  return (
    <Stack gap="lg">
      <FactList
        layout="stacked"
        facts={[
          {
            term: t('reviewDetails'),
            value: (
              <Cluster gap="sm">
                {lead ? done : todo}
                <Text as="span">
                  {lead ? displayName(lead.names) : t('blockedLead')}
                </Text>
              </Cluster>
            ),
          },
          {
            term: t('reviewGuests'),
            value: t('guestsEntered', {
              confirmed: counts.confirmed,
              booked: counts.booked,
            }),
          },
          {
            term: t('reviewRules'),
            value: (
              <Cluster gap="sm">
                {rulesDone ? done : todo}
                <Text as="span">
                  {rules === null
                    ? t('reviewNoRules')
                    : rulesDone
                      ? t('rulesAccepted', { version: rules.version })
                      : t('blockedRules')}
                </Text>
              </Cluster>
            ),
          },
          {
            term: t('reviewPrivacy'),
            value: form.checkIn.privacyConfirmed
              ? t('reviewPrivacyTold')
              : t('reviewPrivacyNot'),
          },
        ]}
      />
      {blockers.length > 0 ? (
        <Notice tone="danger">
          {blockers.map((blocker) => (
            <p key={blocker}>
              {blocker === 'lead_guest_not_confirmed'
                ? t('blockedLead')
                : blocker === 'house_rules_outdated'
                  ? t('blockedOutdated')
                  : t('blockedRules')}
            </p>
          ))}
        </Notice>
      ) : null}
      {wasBusy ? <Notice tone="info">{t('busyTryAgain')}</Notice> : null}
      {hasFailed ? <Notice tone="danger">{t('generalError')}</Notice> : null}
      <Cluster gap="sm" className="check-in-actions">
        <Button variant="quiet" onClick={onBack}>
          {t('back')}
        </Button>
        <Button
          variant="primary"
          isLoading={isBusy}
          onClick={() => void submit()}
        >
          {t('submit')}
        </Button>
      </Cluster>
    </Stack>
  )
}
