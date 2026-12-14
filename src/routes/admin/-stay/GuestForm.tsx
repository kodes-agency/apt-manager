// The owner's guest card (architecture 7.2 steps 6-7): enter a guest taken on arrival, or correct one. The same
// rules as the guest's own form run on the server; refused fields come back named, in plain words, beside the field.
// Prefilled only from the audited register, so ID values reach this form only after a logged view.
import { useState } from 'react'
import type { SubmitEvent } from 'react'
import { editGuestFn, enterGuestFn } from '#/server/admin/stay-actions'
import type { RegisterGuest } from '#/server/admin/stays-work'
import { Button, CheckboxField, Cluster, Stack } from '#/ui'
import { isSuccess } from '../-shared/action-line'
import { ActionAnswer } from './ActionAnswer'
import { GuestIdentityGrid, GuestOwnDates } from './GuestFormFields'
import { readGuestCard } from './guest-form-card'
import { useAdminAction } from '../-shared/use-admin-action'

export interface GuestFormProps {
  readonly stayId: string
  /** The guest to correct, from the register; absent to enter a new one. */
  readonly guest?: RegisterGuest
  /** For a new guest: whether to start with "lead guest" ticked (no lead yet). */
  readonly suggestLead?: boolean
  readonly onDone: () => void
  readonly onCancel: () => void
}

export function GuestForm({
  stayId,
  guest,
  suggestLead = false,
  onDone,
  onCancel,
}: GuestFormProps) {
  const action = useAdminAction({ refresh: true })
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({})

  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    const { identity, own, isLead } = readGuestCard(
      new FormData(event.currentTarget),
    )
    const line = await action.run(guest ? 'edit' : 'enter', () =>
      guest
        ? editGuestFn({
            data: { stayId, guestId: guest.id, identity, ...own },
          })
        : enterGuestFn({ data: { stayId, isLead, identity, ...own } }),
    )
    setErrors(
      line.fieldErrors
        ? Object.fromEntries(line.fieldErrors.map((e) => [e.field, e.message]))
        : {},
    )
    if (isSuccess(line)) onDone()
  }

  return (
    <form
      className="guest-form"
      onSubmit={submit}
      noValidate
      aria-label={guest ? 'Correct the guest' : 'Enter a guest'}
    >
      <Stack gap="md">
        <GuestIdentityGrid guest={guest} errors={errors} />
        <GuestOwnDates guest={guest} errors={errors} />
        {guest ? null : (
          <CheckboxField
            label="This is the lead guest"
            name="isLead"
            defaultChecked={suggestLead}
          />
        )}
        <ActionAnswer line={action.line} />
        <Cluster gap="sm">
          <Button
            type="submit"
            variant="primary"
            isLoading={action.busy !== null}
          >
            {guest ? 'Save the correction' : 'Save guest'}
          </Button>
          <Button variant="quiet" onClick={onCancel}>
            Cancel
          </Button>
        </Cluster>
      </Stack>
    </form>
  )
}
