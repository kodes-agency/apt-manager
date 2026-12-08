// The house rules in both languages. Each real change raises the version by one: a guest's acceptance records
// which version they accepted.
import { useRouter } from '@tanstack/react-router'
import type { SubmitEvent } from 'react'
import { saveHouseRulesFn } from '#/server/admin/settings'
import type { HouseRulesView } from '#/server/admin/settings-work'
import { Button, Card, Stack, Text, TextAreaField } from '#/ui'
import { ActionStatus, useAction } from './use-action'

export function HouseRulesForm({ rules }: { readonly rules: HouseRulesView }) {
  const router = useRouter()
  const { isBusy, result, run, clear } = useAction()
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const en = String(data.get('en') ?? '')
    const bg = String(data.get('bg') ?? '')
    void run(async () => {
      const outcome = await saveHouseRulesFn({ data: { en, bg } })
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
      <form className="ui-stack ui-gap-md" onSubmit={submit} onChange={clear}>
        <Text tone="soft">
          {rules.version === null
            ? 'Not written yet. Guests cannot finish check-in until they are.'
            : `Version ${rules.version}. Guests accept the version current when they check in.`}
        </Text>
        <Stack gap="md">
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
        <ActionStatus result={result} />
      </form>
    </Card>
  )
}
