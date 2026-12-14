// The house rules: the few picked out as signs, and the full text in both languages. Each real change raises the
// version by one: a guest's acceptance records which version they accepted. A save sends the version the inputs were
// filled from, not the page's newest one (use-loaded-snapshot.ts).
import { useRouter } from '@tanstack/react-router'
import { useRef, useState } from 'react'
import type { SubmitEvent } from 'react'
import { CHANGED_ELSEWHERE_LOAD_LATEST_MESSAGE } from '#/shared/changed-elsewhere'
import { saveHouseRulesFn } from '#/server/admin/settings'
import type { HouseRulesView } from '#/server/admin/settings-work'
import { Button, Card, Heading, Notice, Stack, Text, TextAreaField } from '#/ui'
import { RuleHighlightsEditor } from './RuleHighlightsEditor'
import type { RuleDraft } from './RuleHighlightsEditor'
import { ActionStatus } from '../-shared/ActionStatus'
import type { SnapshotRules } from '../-shared/loaded-snapshot'
import { useAdminAction } from '../-shared/use-admin-action'
import {
  useFocusFirstField,
  useLoadedSnapshot,
  useRestart,
} from '../-shared/use-loaded-snapshot'

const NEW_RULE = {
  sign: 'info',
  kind: 'forbidden',
  title: { en: '', bg: '' },
  detail: { en: '', bg: '' },
} as const

const RULES: SnapshotRules<HouseRulesView> = {
  versionOf: (rules) => rules.version,
  isSameContent: (a, b) =>
    a.en === b.en &&
    a.bg === b.bg &&
    JSON.stringify(a.highlights) === JSON.stringify(b.highlights),
}

interface Props {
  readonly rules: HouseRulesView
}

export function HouseRulesForm({ rules }: Props) {
  const { generation, restart } = useRestart()
  return (
    <HouseRulesFields
      key={generation}
      rules={rules}
      onLoadLatest={restart}
      isRestarted={generation > 0}
    />
  )
}

function HouseRulesFields({
  rules,
  onLoadLatest,
  isRestarted,
}: Props & {
  readonly onLoadLatest: () => Promise<void>
  readonly isRestarted: boolean
}) {
  const router = useRouter()
  const formRef = useRef<HTMLFormElement>(null)
  useFocusFirstField(formRef, isRestarted)
  const { isBusy, line, run, clear } = useAdminAction()
  const { loaded, confirmSaved } = useLoadedSnapshot(rules, RULES)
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
        data: { en, bg, highlights, expectedVersion: loaded.version },
      })
      if (!outcome.ok && 'kind' in outcome) {
        return {
          tone: 'danger',
          text: CHANGED_ELSEWHERE_LOAD_LATEST_MESSAGE,
          loadLatest: true,
        }
      }
      if (!outcome.ok) return { tone: 'danger', text: outcome.message }
      // Recorded with the rules as stored, not as loaded: a later write that leaves them alone then moves the form on.
      confirmSaved({
        ...loaded,
        version: outcome.version,
        en: outcome.en,
        bg: outcome.bg,
        highlights: outcome.highlights,
      })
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
      <form
        ref={formRef}
        className="ui-stack ui-gap-lg"
        onSubmit={submit}
        onChange={clear}
      >
        {loaded.version === null ? (
          <Notice tone="warning" title="No house rules yet" announce="none">
            Until you save them, guests finish check-in without accepting any
            rules.
          </Notice>
        ) : (
          <Text tone="soft">
            {`Version ${loaded.version}. Guests accept the version current when they check in.`}
          </Text>
        )}
        <Stack gap="md">
          <Heading level={3} size="sm">
            Rules shown as signs
          </Heading>
          <RuleHighlightsEditor
            rules={drafts}
            limits={loaded.limits}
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
            defaultValue={loaded.en}
            rows={8}
            lang="en"
          />
          <TextAreaField
            label="Bulgarian"
            name="bg"
            defaultValue={loaded.bg}
            rows={8}
            lang="bg"
          />
        </Stack>
        <div>
          <Button type="submit" variant="primary" isLoading={isBusy}>
            Save house rules
          </Button>
        </div>
        <ActionStatus line={line} onLoadLatest={onLoadLatest} />
      </form>
    </Card>
  )
}
