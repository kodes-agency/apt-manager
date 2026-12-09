// The house rules as the guest sees them: the owner's highlighted rules as signs, and the full text in a dialog.
// Check-in shows the signs with their details and accepts the full text (RulesStep.tsx); the home page keeps a
// compact row of the signs in sight during the stay.
import { useState } from 'react'
import {
  Button,
  Card,
  Dialog,
  Prose,
  RuleList,
  Stack,
  useLocale,
  useT,
} from '#/ui'
import type { Locale, Rule } from '#/ui'
import type { HouseRulesView, RuleHighlight } from '#/server/guest/check-in'
import { homeMessages } from './home-messages'

/** The highlighted rules in the page language. */
export function rulesIn(
  highlights: readonly RuleHighlight[],
  locale: Locale,
): readonly Rule[] {
  return highlights.map((rule) => ({
    sign: rule.sign,
    kind: rule.kind,
    title: rule.title[locale],
    detail: rule.detail[locale],
  }))
}

/** Paragraphs are separated by blank lines in the owner's text. */
function paragraphs(text: string): readonly string[] {
  return text
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter((part) => part !== '')
}

/** The owner's full text, a paragraph per blank line. */
export function RulesText({ text }: { readonly text: string }) {
  return (
    <Prose>
      {paragraphs(text).map((part, index) => (
        // The owner may write the same line twice, so the place in the text is part of the key.
        <p key={`${index}-${part}`}>{part}</p>
      ))}
    </Prose>
  )
}

interface FullRulesDialogProps {
  readonly isOpen: boolean
  readonly onClose: () => void
  readonly rules: HouseRulesView
  readonly title: string
  readonly versionLabel: string
  readonly closeLabel: string
  /** The signs with their details above the text: for a page that shows only the compact row. */
  readonly withSigns?: boolean
}

export function FullRulesDialog({
  isOpen,
  onClose,
  rules,
  title,
  versionLabel,
  closeLabel,
  withSigns = false,
}: FullRulesDialogProps) {
  const locale = useLocale()
  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title={title}
      description={versionLabel}
      size="md"
      actions={
        <Button variant="primary" onClick={onClose}>
          {closeLabel}
        </Button>
      }
    >
      <Stack gap="md">
        {withSigns && rules.highlights.length > 0 ? (
          <RuleList rules={rulesIn(rules.highlights, locale)} />
        ) : null}
        <RulesText text={rules.text[locale]} />
      </Stack>
    </Dialog>
  )
}

/** The home page's reminder: the signs with their titles, and the full rules one tap away. */
export function HouseRulesCard({ rules }: { readonly rules: HouseRulesView }) {
  const t = useT(homeMessages)
  const locale = useLocale()
  const [isOpen, setIsOpen] = useState(false)
  return (
    <Card
      as="section"
      title={t('rulesTitle')}
      titleLevel={2}
      actions={
        <Button variant="quiet" size="sm" onClick={() => setIsOpen(true)}>
          {t('rulesAll')}
        </Button>
      }
    >
      <RuleList layout="compact" rules={rulesIn(rules.highlights, locale)} />
      <FullRulesDialog
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        rules={rules}
        title={t('rulesTitle')}
        versionLabel={t('rulesVersion', { version: rules.version })}
        closeLabel={t('rulesDone')}
        withSigns
      />
    </Card>
  )
}
