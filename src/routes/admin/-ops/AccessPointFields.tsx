// The three groups of fields of the access point form. Each renders as siblings inside the form's stack; the form owns
// the state (use-access-point-form.ts) and passes down only what a group shows.
import type {
  ApartmentOption,
  GuideOption,
} from '#/server/admin/access-points-work'
import { CheckboxField, SelectField, TextAreaField, TextField } from '#/ui'
import {
  KIND_LABELS,
  METHOD_LABELS,
  ROLE_LABELS,
  SHOW_FROM_LABELS,
  options,
} from './access-point-labels'
import type { Point } from './access-point-labels'

type Issues = Readonly<Record<string, string>>

interface IdentityProps {
  readonly point: Point | null
  readonly apartments: readonly ApartmentOption[]
  readonly issues: Issues
  readonly onApartmentChange: (apartmentId: string) => void
}

export function AccessPointIdentityFields({
  point,
  apartments,
  issues,
  onApartmentChange,
}: IdentityProps) {
  return (
    <>
      <TextField
        label="Name"
        hint="Guests see it as the title of this way in, like 'Apartment door' or 'Gate lockbox'."
        name="name"
        defaultValue={point?.name ?? ''}
        maxLength={80}
        error={issues.name}
        required
      />
      <TextField
        label="Title in Bulgarian"
        hint="Optional: shown on Bulgarian pages instead of the name above."
        name="nameBg"
        defaultValue={point?.label?.bg ?? ''}
        maxLength={80}
        lang="bg"
        error={issues.nameBg}
      />
      <div className="ops-grid-2">
        <SelectField
          label="Kind"
          name="kind"
          options={options(KIND_LABELS)}
          placeholder={false}
          defaultValue={point?.kind ?? 'apartment_door'}
        />
        <SelectField
          label="Belongs to"
          name="apartmentId"
          options={apartments.map((a) => ({
            value: a.id,
            label: `Apartment ${a.code}`,
          }))}
          placeholder="Shared by every apartment"
          defaultValue={point?.apartmentId ?? ''}
          onChange={(event) => onApartmentChange(event.target.value)}
          error={issues.apartmentId}
        />
      </div>
    </>
  )
}

interface WayInProps {
  readonly point: Point | null
  readonly method: Point['method']
  readonly issues: Issues
  readonly onMethodChange: (method: string) => void
}

export function AccessPointWayInFields({
  point,
  method,
  issues,
  onMethodChange,
}: WayInProps) {
  return (
    <>
      <SelectField
        label="How guests get in"
        name="method"
        options={options(METHOD_LABELS)}
        placeholder={false}
        value={method}
        onChange={(event) => onMethodChange(event.target.value)}
      />
      {method === 'provider_code' ? (
        <TextField
          label="SwitchBot keypad id"
          hint="12 capital letters and digits, from the SwitchBot app."
          name="providerDeviceId"
          defaultValue={point?.providerDeviceId ?? ''}
          autoCapitalize="characters"
          autoComplete="off"
          spellCheck={false}
          error={issues.providerDeviceId}
          required
        />
      ) : null}
      {method === 'static_code' ? (
        <TextField
          label="Code"
          hint={
            point?.hasStaticCode
              ? 'Leave empty to keep the stored code.'
              : 'Stored encrypted. Guests see it only when the rules allow.'
          }
          name="staticCode"
          type="password"
          autoComplete="new-password"
          width="code"
          error={issues.staticCode}
          required={!point?.hasStaticCode}
        />
      ) : null}
      <TextAreaField
        label="Instructions (English)"
        hint={
          method === 'instructions'
            ? 'Shown to the guest. Both languages are needed.'
            : 'Optional: shown with the code. If you write one language, write both.'
        }
        name="instructionsEn"
        defaultValue={point?.instructions?.en ?? ''}
        rows={3}
        lang="en"
        error={issues.instructions}
      />
      <TextAreaField
        label="Instructions (Bulgarian)"
        name="instructionsBg"
        defaultValue={point?.instructions?.bg ?? ''}
        rows={3}
        lang="bg"
      />
    </>
  )
}

interface VisibilityProps {
  readonly point: Point | null
  readonly method: Point['method']
  readonly showFrom: Point['showFrom']
  readonly apartmentId: string
  readonly guideOptions: readonly GuideOption[]
  readonly issues: Issues
  readonly onShowFromChange: (showFrom: string) => void
}

export function AccessPointVisibilityFields({
  point,
  method,
  showFrom,
  apartmentId,
  guideOptions,
  issues,
  onShowFromChange,
}: VisibilityProps) {
  return (
    <>
      <div className="ops-grid-2">
        <SelectField
          label="Role"
          name="role"
          options={options(ROLE_LABELS)}
          placeholder={false}
          defaultValue={point?.role ?? 'primary'}
        />
        <SelectField
          label="Shown to guests"
          name="showFrom"
          hint={
            method === 'instructions'
              ? "Choose 'Always' so guests see these directions before check-in."
              : undefined
          }
          options={options(SHOW_FROM_LABELS)}
          placeholder={false}
          value={showFrom}
          onChange={(event) => onShowFromChange(event.target.value)}
        />
      </div>
      <SelectField
        label="Guide for guests"
        hint="A guide that explains this way in, linked on the guest's access page while they may read it. Shared guides and this apartment's guides are offered."
        name="guideId"
        key={apartmentId}
        options={guideOptions.map((guide) => ({
          value: guide.id,
          label: guide.isPublished ? guide.title : `${guide.title} (draft)`,
        }))}
        placeholder="No guide"
        defaultValue={point?.guideId ?? ''}
        error={issues.guideId}
      />
      <TextField
        label="Order on the guest page"
        name="sortOrder"
        inputMode="numeric"
        defaultValue={String(point?.sortOrder ?? 0)}
        width="short"
        error={issues.sortOrder}
      />
      <CheckboxField
        label="In use"
        hint="Turn off to hide it from guests without deleting it."
        name="active"
        defaultChecked={point?.active ?? true}
      />
    </>
  )
}
