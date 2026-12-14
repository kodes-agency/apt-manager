// One group of settings keys as one form. All of its keys are sent together; the server checks each against the
// key's own schema and stores nothing if one is wrong, so the messages here name fields, never a stored value. The
// form sends back the values its inputs were filled from, not the page's newest data (use-loaded-snapshot.ts).
import { useRouter } from '@tanstack/react-router'
import { useRef, useState } from 'react'
import type { SubmitEvent } from 'react'
import { CHANGED_ELSEWHERE_LOAD_LATEST_MESSAGE } from '#/shared/changed-elsewhere'
import { saveSettingsFn } from '#/server/admin/settings'
import type { SettingGroupView } from '#/server/admin/settings-work'
import { Button, Card, CheckboxField, Stack, Text, TextField } from '#/ui'
import { ActionStatus } from '../-shared/ActionStatus'
import type { SnapshotRules } from '../-shared/loaded-snapshot'
import { useAdminAction } from '../-shared/use-admin-action'
import {
  useFocusFirstField,
  useLoadedSnapshot,
  useRestart,
} from '../-shared/use-loaded-snapshot'

type FieldView = SettingGroupView['fields'][number]

function valuesOf(
  form: HTMLFormElement,
  fields: readonly FieldView[],
): Record<string, string | boolean> {
  const data = new FormData(form)
  return Object.fromEntries(
    fields.map((field) => [
      field.key,
      field.input === 'checkbox'
        ? data.has(field.key)
        : String(data.get(field.key) ?? ''),
    ]),
  )
}

function Field({
  field,
  error,
}: {
  readonly field: FieldView
  readonly error: string | undefined
}) {
  if (field.input === 'checkbox') {
    return (
      <CheckboxField
        label={field.label}
        hint={field.hint ?? undefined}
        name={field.key}
        defaultChecked={field.value === true}
        error={error}
      />
    )
  }
  const unit = field.unit === null ? '' : ` (${field.unit})`
  return (
    <TextField
      label={`${field.label}${unit}`}
      hint={field.hint ?? undefined}
      name={field.key}
      defaultValue={String(field.value)}
      inputMode={
        field.input === 'number' || field.input === 'ids'
          ? 'numeric'
          : undefined
      }
      autoComplete="off"
      width={
        field.input === 'phone' || field.input === 'ids' ? 'full' : 'short'
      }
      error={error}
    />
  )
}

/** The group's values in its own order: they are the version, as the server compares them key by key. */
const groupVersion = (group: SettingGroupView): string =>
  JSON.stringify(group.fields.map((field) => field.value))

const RULES: SnapshotRules<SettingGroupView> = {
  versionOf: groupVersion,
  isSameContent: (a, b) => groupVersion(a) === groupVersion(b),
}

interface Props {
  readonly group: SettingGroupView
}

export function SettingsGroupForm({ group }: Props) {
  const { generation, restart } = useRestart()
  return (
    <SettingsGroupFields
      key={generation}
      group={group}
      onLoadLatest={restart}
      isRestarted={generation > 0}
    />
  )
}

function SettingsGroupFields({
  group,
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
  const { loaded: shown, confirmSaved } = useLoadedSnapshot(group, RULES)
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({})
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    const values = valuesOf(event.currentTarget, shown.fields)
    // What the inputs were filled from: the server refuses the save if any of these keys was saved again since.
    const loaded = Object.fromEntries(
      shown.fields.map((field) => [field.key, field.value]),
    )
    void run(async () => {
      const outcome = await saveSettingsFn({ data: { values, loaded } })
      if (!outcome.ok && 'kind' in outcome) {
        // No reload here: it would put the newer values over what was typed. "Load the latest" does, when asked.
        return {
          tone: 'danger',
          text: CHANGED_ELSEWHERE_LOAD_LATEST_MESSAGE,
          loadLatest: true,
        }
      }
      if (!outcome.ok) {
        setErrors(outcome.errors)
        return {
          tone: 'danger',
          text: 'Nothing was saved. Check the marked fields.',
        }
      }
      setErrors({})
      confirmSaved({
        ...shown,
        fields: shown.fields.map((field) => ({
          ...field,
          value: outcome.values[field.key] ?? field.value,
        })),
      })
      await router.invalidate()
      return {
        tone: 'success',
        text:
          outcome.changed === 0
            ? 'Nothing changed.'
            : `Saved ${outcome.changed} ${outcome.changed === 1 ? 'setting' : 'settings'}.`,
      }
    })
  }
  return (
    <Card as="section" title={shown.title} titleLevel={2}>
      <form
        ref={formRef}
        className="ui-stack ui-gap-md"
        onSubmit={submit}
        onChange={clear}
        aria-label={shown.title}
        noValidate
      >
        <Text tone="soft">{shown.intro}</Text>
        <Stack gap="md">
          {shown.fields.map((field) => (
            <Field key={field.key} field={field} error={errors[field.key]} />
          ))}
        </Stack>
        <div>
          <Button type="submit" variant="primary" isLoading={isBusy}>
            Save {shown.title.toLowerCase()}
          </Button>
        </div>
        <ActionStatus line={line} onLoadLatest={onLoadLatest} />
      </form>
    </Card>
  )
}
