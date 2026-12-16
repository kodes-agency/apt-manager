// The lead guest's step of the check-in page: what to have ready with the short privacy notice, then the card, then
// a short note once the card is saved.
import { Button, Cluster, Icon, Notice, Stack, Text, useT } from '#/ui'
import type { CheckInFormView } from '#/server/guest/check-in'
import { DraftCard } from './DraftCard'
import { PrivacyNotice } from './PrivacyNotice'
import { displayName } from './form-model'
import { checkInMessages } from './messages'

export interface LeadStepProps {
  readonly token: string
  readonly form: CheckInFormView
  readonly lead: CheckInFormView['checkIn']['guests'][number] | undefined
  readonly hasStarted: boolean
  /** The draft was there when the page opened: the first screen was skipped, so the card shows the short notice. */
  readonly isResumed: boolean
  /** The card was saved but the form could not be read again: only a reload shows the saved card. */
  readonly hasRefreshFailed: boolean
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
export function LeadStep({
  token,
  form,
  lead,
  hasStarted,
  isResumed,
  hasRefreshFailed,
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
            <Icon name="clock" />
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
            <Icon name="arrow" />
          </Button>
        </Cluster>
      </Stack>
    )
  }
  // Saved on the server, but this page still holds the unsaved card: saving it again would be refused, so the card
  // gives way to a reload, which opens the page on the saved card.
  if (hasRefreshFailed) {
    return (
      <Notice
        tone="warning"
        title={t('leadSavedReload')}
        actions={
          <Button variant="primary" onClick={() => window.location.reload()}>
            {t('reload')}
          </Button>
        }
      />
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
