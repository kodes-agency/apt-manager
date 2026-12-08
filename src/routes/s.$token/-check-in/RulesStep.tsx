// The house rules (decision 89): the text in the page language with its version, accepted to submit. The server
// records the version and the time. A version the host replaced meanwhile is refused and the page shows the new one.
import { useState } from 'react'
import {
  Button,
  CheckboxField,
  Cluster,
  Notice,
  Prose,
  Stack,
  Text,
  useLocale,
  useT,
} from '#/ui'
import { acceptCheckInRules } from '#/server/guest/check-in'
import type { CheckInFormView } from '#/server/guest/check-in'
import { checkInMessages } from './messages'

interface RulesStepProps {
  readonly token: string
  readonly form: CheckInFormView
  readonly refresh: () => Promise<void>
  readonly onUnavailable: () => void
  readonly onBack: () => void
  readonly onNext: () => void
}

type Problem = 'changed' | 'missing' | 'other' | null

/** Paragraphs are separated by blank lines in the owner's text. */
function paragraphs(text: string): readonly string[] {
  return text
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter((part) => part !== '')
}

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

  async function accept() {
    if (rules === null || alreadyAccepted) return onNext()
    if (!isTicked) return setProblem('missing')
    setIsBusy(true)
    try {
      const outcome = await acceptCheckInRules({
        data: { token, version: rules.version },
      })
      if (outcome.kind === 'unavailable') return onUnavailable()
      if (outcome.kind === 'refused') {
        await refresh()
        setIsTicked(false)
        return setProblem(
          outcome.reason === 'house_rules_changed' ? 'changed' : 'other',
        )
      }
      await refresh()
      onNext()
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
          <Prose>
            {paragraphs(rules.text[locale]).map((part) => (
              <p key={part}>{part}</p>
            ))}
          </Prose>
          {problem === 'changed' ? (
            <Notice tone="warning">{t('rulesChanged')}</Notice>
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
      <Cluster gap="sm">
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
