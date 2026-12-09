// The house rules: the few picked out as signs, and the full text in both languages. Each real change raises the
// version by one: a guest's acceptance records which version they accepted.
import { useRouter } from '@tanstack/react-router'
import { useRef, useState } from 'react'
import type { SubmitEvent } from 'react'
import { saveHouseRulesFn } from '#/server/admin/settings'
import type { HouseRulesView } from '#/server/admin/settings-work'
import { Button, Card, Heading, Notice, Stack, Text, TextAreaField } from '#/ui'
import { RuleHighlightsEditor } from './RuleHighlightsEditor'
import type { RuleDraft } from './RuleHighlightsEditor'
import { ActionStatus } from '../-shared/ActionStatus'
import { useAdminAction } from '../-shared/use-admin-action'

const NEW_RULE = {
  sign: 'info',
  kind: 'forbidden',
  title: { en: '', bg: '' },
  detail: { en: '', bg: '' },
} as const

export function HouseRulesForm({ rules }: { readonly rules: HouseRulesView }) {
  const router = useRouter()
  const { isBusy, line, run, clear } = useAdminAction()
  const [drafts, setDrafts] = useState<readonly RuleDraft[]>(() =>
    rules.highlights.map((rule, id) => ({ ...rule, id })),
  )
  const nextId = useRef(rules.highlights.length)
  const change = (next: readonly RuleDraft[]) => {
    clear()
    setDrafts(next)
  }
  const add = () => {
    const id = nextId.current
    nextId.current = id + 1
    change([...drafts, { ...NEW_RULE, id }])
  }
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const en = String(data.get('en') ?? '')
    const bg = String(data.get('bg') ?? '')
    const highlights = drafts.map(({ sign, kind, title, detail }) => ({
      sign,
      kind,
      title,
      detail,
    }))
    void run(async () => {
      const outcome = await saveHouseRulesFn({
        data: { en, bg, highlights, expectedVersion: rules.version },
      })
      if (!outcome.ok) return { tone: 'danger', text: outcome.message }
      await router.invalidate()
      return {
        tone: 'success',
        text: outcome.changed
          ? `Saved as version ${outcome.version}.`
          : 'Nothing changed.',
      }
    })
  }
  return (
    <Card as="section" title="House rules" titleLevel={2}>
      <form className="ui-stack ui-gap-lg" onSubmit={submit} onChange={clear}>
        {rules.version === null ? (
          <Notice tone="warning" title="No house rules yet" announce="none">
            Until you save them, guests finish check-in without accepting any
            rules.
          </Notice>
        ) : (
          <Text tone="soft">
            {`Version ${rules.version}. Guests accept the version current when they check in.`}
          </Text>
        )}
        <Stack gap="md">
          <Heading level={3} size="sm">
            Rules shown as signs
          </Heading>
          <RuleHighlightsEditor
            rules={drafts}
            limits={rules.limits}
            onChange={change}
            onAdd={add}
          />
        </Stack>
        <Stack gap="md">
          <Heading level={3} size="sm">
            Full text
          </Heading>
          <TextAreaField
            label="English"
            name="en"
            defaultValue={rules.en}
            rows={8}
            lang="en"
          />
          <TextAreaField
            label="Bulgarian"
            name="bg"
            defaultValue={rules.bg}
            rows={8}
            lang="bg"
          />
        </Stack>
        <div>
          <Button type="submit" variant="primary" isLoading={isBusy}>
            Save house rules
          </Button>
        </div>
        <ActionStatus line={line} />
      </form>
    </Card>
  )
}
