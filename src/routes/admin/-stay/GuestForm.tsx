// The owner's guest card (architecture 7.2 steps 6-7): enter a guest taken on arrival, or correct one. The same
// rules as the guest's own form run on the server; refused fields come back named, in plain words, beside the field.
// Prefilled only from the audited register, so ID values reach this form only after a logged view.
import { useState } from 'react'
import type { SubmitEvent } from 'react'
import { DOCUMENT_TYPES, IDENTITY_FIELDS } from '#/modules/check-in'
import type { DocumentType, IdentityField } from '#/modules/check-in'
import { editGuestFn, enterGuestFn } from '#/server/admin/stay-actions'
import type { RegisterGuest } from '#/server/admin/stays-work'
import { COUNTRY_CODES, USER_ASSIGNED_CODES } from '#/shared/countries'
import {
  Button,
  CheckboxField,
  Cluster,
  DateField,
  RadioGroup,
  SelectField,
  Stack,
  TextField,
} from '#/ui'
import type { SelectOption } from '#/ui'
import { isSuccess } from '../-shared/action-line'
import { ActionAnswer } from './ActionAnswer'
import { useAdminAction } from '../-shared/use-admin-action'

const NAMES = new Intl.DisplayNames(['en'], { type: 'region' })
const COUNTRY_OPTIONS: readonly SelectOption[] = [
  ...COUNTRY_CODES,
  ...USER_ASSIGNED_CODES,
]
  .map((code) => ({
    value: code,
    label: code === 'XK' ? 'Kosovo' : (NAMES.of(code) ?? code),
  }))
  .sort((a, b) => a.label.localeCompare(b.label, 'en'))

// The words of the module's document types; a new type fails to compile here until it has its words.
const DOCUMENT_NAMES: Readonly<Record<DocumentType, string>> = {
  ICA: 'ID card',
  PAS: 'Passport',
  DRL: 'Driving licence',
}
const DOCUMENT_OPTIONS: readonly SelectOption[] = DOCUMENT_TYPES.map(
  (value) => ({ value, label: DOCUMENT_NAMES[value] }),
)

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
  const identity = guest?.identity ?? null
  const valueOf = (field: IdentityField): string => {
    const value = identity?.[field]
    return typeof value === 'string' ? value : ''
  }

  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const text = (name: string): string => {
      const value = form.get(name)
      return typeof value === 'string' ? value.trim() : ''
    }
    // "No date printed" answers the date of issue for a document that prints none; a date typed beside it wins.
    const notPrinted = form.get('issueDateNotPrinted') === 'on'
    const card = Object.fromEntries([
      ...IDENTITY_FIELDS.map((field) => [field, text(field)] as const).filter(
        ([, value]) => value !== '',
      ),
      ...(notPrinted ? [['issueDateNotPrinted', 'yes'] as const] : []),
    ])
    const own = {
      arrivalOn: text('arrivalOn') || null,
      departureOn: text('departureOn') || null,
    }
    const line = await action.run(guest ? 'edit' : 'enter', () =>
      guest
        ? editGuestFn({
            data: { stayId, guestId: guest.id, identity: card, ...own },
          })
        : enterGuestFn({
            data: {
              stayId,
              isLead: form.get('isLead') === 'on',
              identity: card,
              ...own,
            },
          }),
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
        <div className="guest-form__grid">
          <TextField
            label="First name"
            name="firstName"
            defaultValue={valueOf('firstName')}
            error={errors.firstName}
            autoComplete="off"
            required
          />
          <TextField
            label="Middle name"
            name="middleName"
            hint="Bulgarians: the father’s name"
            defaultValue={valueOf('middleName')}
            error={errors.middleName}
            autoComplete="off"
          />
          <TextField
            label="Last name"
            name="lastName"
            defaultValue={valueOf('lastName')}
            error={errors.lastName}
            autoComplete="off"
            required
          />
          <DateField
            label="Date of birth"
            name="birthDate"
            defaultValue={valueOf('birthDate')}
            error={errors.birthDate}
            required
          />
          <RadioGroup
            label="Sex"
            name="sex"
            layout="row"
            defaultValue={valueOf('sex') || undefined}
            error={errors.sex}
            options={[
              { value: 'F', label: 'Female' },
              { value: 'M', label: 'Male' },
            ]}
            required
          />
          <SelectField
            label="Citizenship"
            name="citizenship"
            options={COUNTRY_OPTIONS}
            defaultValue={valueOf('citizenship')}
            error={errors.citizenship}
            required
          />
          <TextField
            label="ЕГН"
            name="egn"
            hint="Bulgarian citizens only"
            inputMode="numeric"
            width="short"
            defaultValue={valueOf('egn')}
            error={errors.egn}
            autoComplete="off"
          />
          <SelectField
            label="Document type"
            name="documentType"
            options={DOCUMENT_OPTIONS}
            defaultValue={valueOf('documentType')}
            error={errors.documentType}
          />
          <TextField
            label="Document number"
            name="documentNumber"
            width="short"
            defaultValue={valueOf('documentNumber')}
            error={errors.documentNumber}
            autoComplete="off"
          />
          <SelectField
            label="Document country"
            name="documentCountry"
            options={COUNTRY_OPTIONS}
            defaultValue={valueOf('documentCountry')}
            error={errors.documentCountry}
          />
          <DateField
            label="Date of issue"
            name="documentIssuedOn"
            hint="Needed for Bulgarian, EU/EEA/Swiss and OECD documents"
            defaultValue={valueOf('documentIssuedOn')}
            error={errors.documentIssuedOn}
          />
          <CheckboxField
            label="No date of issue printed on the document"
            name="issueDateNotPrinted"
            defaultChecked={identity?.issueDateNotPrinted === 'yes'}
          />
        </div>
        <fieldset className="guest-form__own">
          <legend>
            Own dates, only if this guest came or left on other days
          </legend>
          <DateField
            label="Arrived on"
            name="arrivalOn"
            defaultValue={guest?.arrivalOn ?? ''}
            error={errors.arrivalOn}
          />
          <DateField
            label="Left on"
            name="departureOn"
            defaultValue={guest?.departureOn ?? ''}
            error={errors.departureOn}
          />
        </fieldset>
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
