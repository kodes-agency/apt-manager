// The house rules (decision 89): the rules in the page language with their version, accepted to submit. When the
// owner highlighted some, they show as signs and the full text opens from a link; otherwise the text shows as it
// is. The server records the version and the time. A version the host replaced meanwhile is refused and the page
// shows the new one.
import { useRef, useState } from 'react'
import {
  Button,
  CheckboxField,
  Cluster,
  Notice,
  RuleList,
  Stack,
  Text,
  useLocale,
  useT,
} from '#/ui'
import { acceptCheckInRules } from '#/server/guest/check-in'
import type { CheckInFormView } from '#/server/guest/check-in'
import { FullRulesDialog, RulesText, rulesIn } from '../-guest/HouseRules'
import { checkInMessages } from './messages'
import type { Refreshed } from './check-in-steps'

interface RulesStepProps {
  readonly token: string
  readonly form: CheckInFormView
  readonly refresh: () => Promise<Refreshed>
  readonly onUnavailable: () => void
  readonly onBack: () => void
  readonly onNext: () => void
}

type Problem = 'changed' | 'missing' | 'busy' | 'other' | null

export function RulesStep({
  token,
  form,
  refresh,
  onUnavailable,
  onBack,
  onNext,
}: RulesStepProps) {
  const t = useT(checkInMessages)
  const locale = useLocale()
  const rules = form.houseRules
  const acceptedVersion = form.checkIn.houseRulesAcceptedVersion
  const alreadyAccepted = rules !== null && acceptedVersion === rules.version
  const [isTicked, setIsTicked] = useState(false)
  const [isBusy, setIsBusy] = useState(false)
  const [problem, setProblem] = useState<Problem>(null)
  const [isFullOpen, setIsFullOpen] = useState(false)
  const tickBox = useRef<HTMLInputElement>(null)

  /** The box can sit under the Continue bar on a phone with a long list: bring it, and its error, into sight. Its
   * aria-describedby points at the error, so a screen reader reads it out on focus. */
  function showMissingTick() {
    setProblem('missing')
    tickBox.current?.focus({ preventScroll: true })
    tickBox.current?.scrollIntoView({ block: 'center' })
  }

  async function accept() {
    if (rules === null || alreadyAccepted) return onNext()
    if (!isTicked) return showMissingTick()
    setIsBusy(true)
    try {
      const outcome = await acceptCheckInRules({
        data: { token, version: rules.version },
      })
      if (outcome.kind === 'unavailable') return onUnavailable()
      // Nothing was recorded; the tick stays, so the guest only presses again.
      if (outcome.kind === 'busy') return setProblem('busy')
      if (outcome.kind === 'refused') {
        const refreshed = await refresh()
        setIsTicked(false)
        // "Changed" only when the page could read the new version to show it.
        return setProblem(
          outcome.reason === 'house_rules_changed' && refreshed === 'ok'
            ? 'changed'
            : 'other',
        )
      }
      const refreshed = await refresh()
      if (refreshed === 'failed') return setProblem('other')
      if (refreshed === 'ok') onNext()
    } catch {
      setProblem('other')
    } finally {
      setIsBusy(false)
    }
  }

  return (
    <Stack gap="lg">
      {rules === null ? (
        <Text>{t('rulesNone')}</Text>
      ) : (
        <>
          <Text size="sm" tone="soft">
            {t('rulesVersion', { version: rules.version })}
          </Text>
          {rules.highlights.length === 0 ? (
            <RulesText text={rules.text[locale]} />
          ) : (
            <>
              <RuleList
                rules={rulesIn(rules.highlights, locale)}
                label={t('stepRules')}
              />
              <div>
                <Button variant="quiet" onClick={() => setIsFullOpen(true)}>
                  {t('rulesFull')}
                </Button>
              </div>
              <FullRulesDialog
                isOpen={isFullOpen}
                onClose={() => setIsFullOpen(false)}
                rules={rules}
                title={t('stepRules')}
                versionLabel={t('rulesVersion', { version: rules.version })}
                closeLabel={t('privacyClose')}
              />
            </>
          )}
          {problem === 'changed' ? (
            <Notice tone="warning">{t('rulesChanged')}</Notice>
          ) : null}
          {problem === 'busy' ? (
            <Notice tone="info">{t('busyTryAgain')}</Notice>
          ) : null}
          {problem === 'other' ? (
            <Notice tone="danger">{t('generalError')}</Notice>
          ) : null}
          {alreadyAccepted ? (
            <Notice tone="success">
              {t('rulesAccepted', { version: rules.version })}
            </Notice>
          ) : (
            <CheckboxField
              ref={tickBox}
              name="accept-house-rules"
              label={t('rulesAccept')}
              required
              checked={isTicked}
              error={problem === 'missing' ? t('rulesMissing') : undefined}
              onChange={(event) => {
                setIsTicked(event.target.checked)
                setProblem(null)
              }}
            />
          )}
        </>
      )}
      <Cluster gap="sm" className="check-in-actions">
        <Button variant="quiet" onClick={onBack}>
          {t('back')}
        </Button>
        <Button
          variant="primary"
          isLoading={isBusy}
          onClick={() => void accept()}
        >
          {t('continue')}
        </Button>
      </Cluster>
    </Stack>
  )
}
