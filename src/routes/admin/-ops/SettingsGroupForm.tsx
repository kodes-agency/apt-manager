// One group of settings keys as one form. All of its keys are sent together; the server checks each against the
// key's own schema and stores nothing if one is wrong, so the messages here name fields, never a stored value.
import { useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import type { SubmitEvent } from 'react'
import { CHANGED_ELSEWHERE_MESSAGE } from '#/shared/changed-elsewhere'
import { saveSettingsFn } from '#/server/admin/settings'
import type { SettingGroupView } from '#/server/admin/settings-work'
import { Button, Card, CheckboxField, Stack, Text, TextField } from '#/ui'
import { ActionStatus } from '../-shared/ActionStatus'
import { useAdminAction } from '../-shared/use-admin-action'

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

export function SettingsGroupForm({
  group,
}: {
  readonly group: SettingGroupView
}) {
  const router = useRouter()
  const { isBusy, line, run, clear } = useAdminAction()
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({})
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    const values = valuesOf(event.currentTarget, group.fields)
    // What this page loaded: the server refuses the save if any of these keys was saved again since.
    const loaded = Object.fromEntries(
      group.fields.map((field) => [field.key, field.value]),
    )
    void run(async () => {
      const outcome = await saveSettingsFn({ data: { values, loaded } })
      if (!outcome.ok && 'kind' in outcome) {
        // No reload here: it would show the newer values over what was typed, and the next save would go through.
        return { tone: 'danger', text: CHANGED_ELSEWHERE_MESSAGE }
      }
      if (!outcome.ok) {
        setErrors(outcome.errors)
        return {
          tone: 'danger',
          text: 'Nothing was saved. Check the marked fields.',
        }
      }
      setErrors({})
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
    <Card as="section" title={group.title} titleLevel={2}>
      <form
        className="ui-stack ui-gap-md"
        onSubmit={submit}
        onChange={clear}
        aria-label={group.title}
        noValidate
      >
        <Text tone="soft">{group.intro}</Text>
        <Stack gap="md">
          {group.fields.map((field) => (
            <Field key={field.key} field={field} error={errors[field.key]} />
          ))}
        </Stack>
        <div>
          <Button type="submit" variant="primary" isLoading={isBusy}>
            Save {group.title.toLowerCase()}
          </Button>
        </div>
        <ActionStatus line={line} />
      </form>
    </Card>
  )
}
