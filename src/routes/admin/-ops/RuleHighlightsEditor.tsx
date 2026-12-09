// The rules the owner picks out for guests: each gets a sign, a title in both languages and an optional line of
// detail. Guests see them as signs at check-in and on their home page; the full text stays what they accept.
import { useEffect, useRef } from 'react'
import type { RuleHighlight } from '#/server/admin/settings-work'
import {
  Button,
  RuleSign,
  SelectField,
  Stack,
  Text,
  TextField,
  VisuallyHidden,
} from '#/ui'

/** A rule being edited: `id` keeps its fields in place while rules are added, moved and removed. */
export interface RuleDraft extends RuleHighlight {
  readonly id: number
}

const SIGN_LABELS = {
  smoking: 'Smoking',
  party: 'Parties and music',
  shoes: 'Shoes',
  pets: 'Pets',
  flame: 'Candles and open flame',
  quiet: 'Quiet hours',
  guests: 'Extra guests',
  rubbish: 'Rubbish',
  key: 'Keys',
  window: 'Windows',
  clock: 'Time',
  info: 'Other',
} as const satisfies Record<RuleHighlight['sign'], string>

const KIND_LABELS = {
  forbidden: 'Not allowed',
  asked: 'Please do',
} as const satisfies Record<RuleHighlight['kind'], string>

const optionsOf = (labels: Readonly<Record<string, string>>) =>
  Object.entries(labels).map(([value, label]) => ({ value, label }))
const SIGN_OPTIONS = optionsOf(SIGN_LABELS)
const KIND_OPTIONS = optionsOf(KIND_LABELS)

const isSign = (value: string): value is RuleHighlight['sign'] =>
  Object.hasOwn(SIGN_LABELS, value)
const isKind = (value: string): value is RuleHighlight['kind'] =>
  Object.hasOwn(KIND_LABELS, value)

interface RuleHighlightsEditorProps {
  readonly rules: readonly RuleDraft[]
  readonly limits: {
    readonly rules: number
    readonly title: number
    readonly detail: number
  }
  readonly onChange: (rules: readonly RuleDraft[]) => void
  readonly onAdd: () => void
}

export function RuleHighlightsEditor({
  rules,
  limits,
  onChange,
  onAdd,
}: RuleHighlightsEditorProps) {
  const container = useRef<HTMLDivElement>(null)
  // Where the keyboard goes after the list changes: into a rule just added, or to "Add a rule" after a removal
  // (the pressed button is gone, and focus would otherwise fall back to the top of the page).
  const focusNext = useRef<'new-rule' | 'add-button' | null>(null)
  useEffect(() => {
    const target = focusNext.current
    focusNext.current = null
    if (target === null) return
    const selector =
      target === 'new-rule'
        ? '.rules-editor__rule:last-of-type select'
        : '.rules-editor__add button'
    container.current?.querySelector<HTMLElement>(selector)?.focus()
  }, [rules.length])
  const add = () => {
    focusNext.current = 'new-rule'
    onAdd()
  }
  const remove = (id: number) => {
    focusNext.current = 'add-button'
    onChange(rules.filter((rule) => rule.id !== id))
  }
  const replace = (id: number, next: RuleDraft) =>
    onChange(rules.map((rule) => (rule.id === id ? next : rule)))
  const moveUp = (index: number) =>
    onChange([
      ...rules.slice(0, index - 1),
      rules[index],
      rules[index - 1],
      ...rules.slice(index + 1),
    ])
  return (
    <div ref={container}>
      <Stack gap="md">
        <Text tone="soft">
          {rules.length === 0
            ? 'No rules picked out yet: guests see the full text. Add the few that matter most, and guests see each as a sign with its title.'
            : `Guests see these as signs, at check-in and on their home page, in this order. Up to ${limits.rules}.`}
        </Text>
        {rules.map((rule, index) => (
          <RuleFields
            key={rule.id}
            rule={rule}
            number={index + 1}
            limits={limits}
            onChange={(next) => replace(rule.id, next)}
            onMoveUp={index === 0 ? null : () => moveUp(index)}
            onRemove={() => remove(rule.id)}
          />
        ))}
        <div className="rules-editor__add">
          <Button
            variant="secondary"
            onClick={add}
            disabled={rules.length >= limits.rules}
          >
            Add a rule
          </Button>
        </div>
      </Stack>
    </div>
  )
}

interface RuleFieldsProps {
  readonly rule: RuleDraft
  readonly number: number
  readonly limits: RuleHighlightsEditorProps['limits']
  readonly onChange: (rule: RuleDraft) => void
  readonly onMoveUp: (() => void) | null
  readonly onRemove: () => void
}

function RuleFields({
  rule,
  number,
  limits,
  onChange,
  onMoveUp,
  onRemove,
}: RuleFieldsProps) {
  const text = (
    part: 'title' | 'detail',
    language: 'en' | 'bg',
    value: string,
  ) => onChange({ ...rule, [part]: { ...rule[part], [language]: value } })
  return (
    <fieldset className="rules-editor__rule">
      <legend className="rules-editor__legend">Rule {number}</legend>
      <div className="rules-editor__head">
        <RuleSign name={rule.sign} kind={rule.kind} size="sm" />
        <div className="rules-editor__tools">
          {onMoveUp === null ? null : (
            <Button variant="quiet" size="sm" onClick={onMoveUp}>
              Move up<VisuallyHidden> rule {number}</VisuallyHidden>
            </Button>
          )}
          <Button variant="quiet" size="sm" onClick={onRemove}>
            Remove<VisuallyHidden> rule {number}</VisuallyHidden>
          </Button>
        </div>
      </div>
      <div className="rules-editor__grid">
        <SelectField
          label="Sign"
          placeholder={false}
          options={SIGN_OPTIONS}
          value={rule.sign}
          onChange={(event) => {
            const { value } = event.target
            if (isSign(value)) onChange({ ...rule, sign: value })
          }}
        />
        <SelectField
          label="Shown as"
          placeholder={false}
          options={KIND_OPTIONS}
          value={rule.kind}
          onChange={(event) => {
            const { value } = event.target
            if (isKind(value)) onChange({ ...rule, kind: value })
          }}
        />
        <TextField
          label="Title, English"
          required
          lang="en"
          maxLength={limits.title}
          value={rule.title.en}
          onChange={(event) => text('title', 'en', event.target.value)}
        />
        <TextField
          label="Title, Bulgarian"
          required
          lang="bg"
          maxLength={limits.title}
          value={rule.title.bg}
          onChange={(event) => text('title', 'bg', event.target.value)}
        />
        <TextField
          label="Detail, English"
          hint="Optional: one short line."
          lang="en"
          maxLength={limits.detail}
          value={rule.detail.en}
          onChange={(event) => text('detail', 'en', event.target.value)}
        />
        <TextField
          label="Detail, Bulgarian"
          hint="Optional: one short line."
          lang="bg"
          maxLength={limits.detail}
          value={rule.detail.bg}
          onChange={(event) => text('detail', 'bg', event.target.value)}
        />
      </div>
    </fieldset>
  )
}
