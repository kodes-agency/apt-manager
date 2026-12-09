// The fields of the owner's guest form: the identity grid and the guest's own dates. Uncontrolled, so the form reads
// them from the submitted FormData (guest-form-card.ts).
import { DOCUMENT_TYPES } from '#/modules/check-in'
import type { DocumentType, IdentityField } from '#/modules/check-in'
import type { RegisterGuest } from '#/server/admin/stays-work'
import { COUNTRY_CODES, USER_ASSIGNED_CODES } from '#/shared/countries'
import {
  CheckboxField,
  DateField,
  RadioGroup,
  SelectField,
  TextField,
} from '#/ui'
import type { SelectOption } from '#/ui'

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

interface FieldsProps {
  readonly guest?: RegisterGuest
  readonly errors: Readonly<Record<string, string>>
}

/** The guest's identity as the form shows it: empty for a new guest, the register's values for a correction. */
function identityValues(guest: RegisterGuest | undefined) {
  const identity = guest?.identity ?? null
  return {
    valueOf: (field: IdentityField): string => {
      const value = identity?.[field]
      return typeof value === 'string' ? value : ''
    },
    isIssueDateNotPrinted: identity?.issueDateNotPrinted === 'yes',
  }
}

export function GuestIdentityGrid({ guest, errors }: FieldsProps) {
  const { valueOf, isIssueDateNotPrinted } = identityValues(guest)
  return (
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
        defaultChecked={isIssueDateNotPrinted}
      />
    </div>
  )
}

export function GuestOwnDates({ guest, errors }: FieldsProps) {
  return (
    <fieldset className="guest-form__own">
      <legend>Own dates, only if this guest came or left on other days</legend>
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
  )
}
