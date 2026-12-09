// Create or edit one access point. Only the fields that belong to the chosen way in are shown. The lockbox code is
// typed here and never comes back: an edit leaves the box empty to keep the stored code, and "Show code" is a
// separate action on the list.
import { useState } from 'react'
import type { SubmitEvent } from 'react'
import { saveAccessPointFn } from '#/server/admin/access-points'
import type {
  AccessPointsView,
  ApartmentOption,
  GuideOption,
} from '#/server/admin/access-points-work'
import {
  Button,
  CheckboxField,
  Cluster,
  SelectField,
  TextAreaField,
  TextField,
} from '#/ui'
import { defaultShowFrom } from './access-point-defaults'
import { ActionStatus } from '../-shared/ActionStatus'
import { isSuccess } from '../-shared/action-line'
import { useAdminAction } from '../-shared/use-admin-action'

type Point = AccessPointsView['points'][number]

export const KIND_LABELS: Readonly<Record<Point['kind'], string>> = {
  apartment_door: 'Apartment door',
  building_entrance: 'Building entrance',
  lockbox: 'Lockbox',
  other: 'Other',
}
export const METHOD_LABELS: Readonly<Record<Point['method'], string>> = {
  provider_code: 'SwitchBot keypad code',
  static_code: 'Fixed code',
  instructions: 'Instructions only',
}
export const ROLE_LABELS: Readonly<Record<Point['role'], string>> = {
  primary: 'Normal way in',
  fallback: 'Fallback if the code fails',
}
export const SHOW_FROM_LABELS: Readonly<Record<Point['showFrom'], string>> = {
  always: 'Always',
  after_check_in: 'After check-in',
  arrival_day: 'From the arrival day',
}

const options = <T extends string>(labels: Readonly<Record<T, string>>) =>
  Object.entries<string>(labels).map(([value, label]) => ({ value, label }))

function methodOf(value: string): Point['method'] {
  return value === 'static_code' || value === 'instructions'
    ? value
    : 'provider_code'
}

function showFromOf(value: string): Point['showFrom'] {
  return value === 'always' || value === 'arrival_day'
    ? value
    : 'after_check_in'
}

interface Props {
  readonly point: Point | null
  readonly apartments: readonly ApartmentOption[]
  readonly guides: readonly GuideOption[]
  readonly onDone: () => void
}

const SAVE_REFUSALS: Readonly<Record<string, string>> = {
  unknown_apartment: 'That apartment is not known.',
  unknown_guide: 'That guide no longer exists.',
  not_found: 'This access point no longer exists.',
}

export function AccessPointForm({ point, apartments, guides, onDone }: Props) {
  const { isBusy, line, run, clear } = useAdminAction({ refresh: true })
  const [method, setMethod] = useState<Point['method']>(
    point?.method ?? 'provider_code',
  )
  // A new point starts with the default for its way in, until the owner picks one; an existing point keeps its own.
  const [showFrom, setShowFrom] = useState<Point['showFrom']>(
    point?.showFrom ?? defaultShowFrom(point?.method ?? 'provider_code'),
  )
  const [isShowFromPicked, setIsShowFromPicked] = useState(point !== null)
  const [apartmentId, setApartmentId] = useState(point?.apartmentId ?? '')
  const [issues, setIssues] = useState<Readonly<Record<string, string>>>({})
  // Only the guides this point's guests can ever see: shared ones and the point's apartment's.
  const guideOptions = guides.filter(
    (guide) => guide.apartmentId === null || guide.apartmentId === apartmentId,
  )
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const text = (name: string): string => String(data.get(name) ?? '').trim()
    const code = text('staticCode')
    const values = {
      apartmentId: text('apartmentId') === '' ? null : text('apartmentId'),
      name: text('name'),
      nameBg: text('nameBg'),
      kind: text('kind'),
      method,
      providerDeviceId:
        method === 'provider_code'
          ? text('providerDeviceId').toUpperCase()
          : null,
      ...(method === 'static_code' && code !== '' ? { staticCode: code } : {}),
      instructions: {
        en: String(data.get('instructionsEn') ?? ''),
        bg: String(data.get('instructionsBg') ?? ''),
      },
      role: text('role'),
      showFrom: text('showFrom'),
      active: data.has('active'),
      sortOrder: Number(text('sortOrder')),
      guideId: text('guideId') === '' ? null : text('guideId'),
    }
    void run(async () => {
      const outcome = await saveAccessPointFn({
        data: { id: point?.id ?? null, values },
      })
      if (!outcome.ok) {
        setIssues(outcome.issues)
        return {
          tone: 'danger',
          text:
            SAVE_REFUSALS[outcome.kind] ??
            'Nothing was saved. Check the marked fields.',
        }
      }
      setIssues({})
      return { tone: 'success', text: 'Saved.' }
    }).then((saved) => {
      // Closed once the list shows the saved point (the hook reloads it first).
      if (isSuccess(saved)) onDone()
    })
  }
  return (
    <form
      className="ui-stack ui-gap-md"
      aria-label={point === null ? 'New access point' : `Edit ${point.name}`}
      onSubmit={submit}
      onChange={clear}
      noValidate
    >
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
          onChange={(event) => setApartmentId(event.target.value)}
          error={issues.apartmentId}
        />
      </div>
      <SelectField
        label="How guests get in"
        name="method"
        options={options(METHOD_LABELS)}
        placeholder={false}
        value={method}
        onChange={(event) => {
          const next = methodOf(event.target.value)
          setMethod(next)
          if (!isShowFromPicked) setShowFrom(defaultShowFrom(next))
        }}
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
          onChange={(event) => {
            setIsShowFromPicked(true)
            setShowFrom(showFromOf(event.target.value))
          }}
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
      <Cluster>
        <Button type="submit" variant="primary" isLoading={isBusy}>
          {point === null ? 'Add access point' : 'Save access point'}
        </Button>
        <Button variant="quiet" onClick={onDone} disabled={isBusy}>
          Cancel
        </Button>
      </Cluster>
      <ActionStatus line={line} />
    </form>
  )
}
