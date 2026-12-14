// The lead guest's confirmation that the other guests were told about the privacy notice (decisions 90, 94, 119). The
// notice itself is shown at the start of the form (PrivacyNotice.tsx); here it can be opened again. The confirmation
// is recorded but does not block completing check-in (decision 119).
import { useState } from 'react'
import {
  Button,
  CheckboxField,
  Cluster,
  Notice,
  Prose,
  Stack,
  useT,
} from '#/ui'
import { confirmCheckInPrivacyNotice } from '#/server/guest/check-in'
import type { CheckInFormView } from '#/server/guest/check-in'
import { checkInMessages } from './messages'
import { FullPrivacyNotice } from './PrivacyNotice'
import type { Refreshed } from './check-in-steps'

interface PrivacyStepProps {
  readonly token: string
  readonly form: CheckInFormView
  readonly refresh: () => Promise<Refreshed>
  readonly onUnavailable: () => void
  readonly onBack: () => void
  readonly onNext: () => void
}

export function PrivacyStep({
  token,
  form,
  refresh,
  onUnavailable,
  onBack,
  onNext,
}: PrivacyStepProps) {
  const t = useT(checkInMessages)
  const already = form.checkIn.privacyConfirmed
  const [isTicked, setIsTicked] = useState(already)
  const [isBusy, setIsBusy] = useState(false)
  const [hasFailed, setHasFailed] = useState(false)

  async function next() {
    if (!isTicked || already) return onNext()
    setIsBusy(true)
    try {
      const outcome = await confirmCheckInPrivacyNotice({ data: { token } })
      if (outcome.kind === 'unavailable') return onUnavailable()
      if (outcome.kind === 'refused') return setHasFailed(true)
      const refreshed = await refresh()
      if (refreshed === 'failed') return setHasFailed(true)
      if (refreshed === 'ok') onNext()
    } catch {
      setHasFailed(true)
    } finally {
      setIsBusy(false)
    }
  }

  return (
    <Stack gap="lg">
      <Prose>
        <p>{t('othersToldLede')}</p>
      </Prose>
      <FullPrivacyNotice />
      <CheckboxField
        name="privacy-told"
        label={t('privacyConfirm')}
        hint={t('privacyConfirmHint')}
        checked={isTicked}
        disabled={already}
        onChange={(event) => setIsTicked(event.target.checked)}
      />
      {hasFailed ? <Notice tone="danger">{t('generalError')}</Notice> : null}
      <Cluster gap="sm" className="check-in-actions">
        <Button variant="quiet" onClick={onBack}>
          {t('back')}
        </Button>
        <Button
          variant="primary"
          isLoading={isBusy}
          onClick={() => void next()}
        >
          {t('continue')}
        </Button>
      </Cluster>
    </Stack>
  )
}
