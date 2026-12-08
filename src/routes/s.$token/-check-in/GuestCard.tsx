// One guest's card. Citizenship comes first and decides which fields are asked (the table is in the server's form
// view). Each field is saved on the server as the guest leaves it (a draft); "Save guest" confirms the guest when
// the server's rules pass. `suggestions` is the seam for the document scanner: values to check, never saved as final.
import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import {
  Button,
  Cluster,
  DateField,
  Notice,
  RadioGroup,
  SelectField,
  Stack,
  Text,
  TextField,
  useLocale,
  useT,
} from '#/ui'
import type { CheckInFormView } from '#/server/guest/check-in'
import {
  askOf,
  cardWith,
  documentStarted,
  effectiveArrival,
  firstCodeByField,
  groupOfCountry,
  isMinorOnArrival,
  shownIssues,
} from './form-model'
import type { CardField, CardValues, FieldAsk } from './form-model'
import { checkInMessages, issueMessage } from './messages'
import type { CheckInT } from './messages'
import type { ScanSuggestions } from './scanner'
import { ScanPanel } from './scanner/ScanPanel'
import { useCountryOptions } from './use-country-options'
import { useGuestSaver } from './use-guest-saver'
import type { CardProblem } from './use-guest-saver'

export interface GuestCardProps {
  readonly token: string
  readonly form: CheckInFormView
  readonly isLead: boolean
  /** The id of the draft on the server, when this card continues one. */
  readonly guestId: string | null
  /** The draft's saved values (a reload or a return through the link). */
  readonly initial?: CardValues
  /** Values from a document scan, to check (slice S5). */
  readonly suggestions?: ScanSuggestions
  readonly onConfirmed: () => void
  readonly onCancel?: () => void
  readonly onUnavailable: () => void
}

const SEX_OPTIONS = ['M', 'F'] as const
const DOCUMENT_TYPES = ['ICA', 'PAS', 'DRL'] as const
const PROBLEM_TEXT = {
  lead_exists: 'errLeadExists',
  too_many_guests: 'errTooMany',
  guest_not_found: 'errGuestGone',
  guest_confirmed: 'errGuestConfirmed',
  other: 'generalError',
} as const satisfies Record<
  Exclude<CardProblem, 'unavailable'>,
  keyof (typeof checkInMessages)['en']
>

export function GuestCard({
  token,
  form,
  isLead,
  guestId,
  initial,
  suggestions,
  onConfirmed,
  onCancel,
  onUnavailable,
}: GuestCardProps) {
  const t = useT(checkInMessages)
  const locale = useLocale()
  const [values, setValues] = useState<CardValues>(() =>
    cardWith({ ...initial, ...suggestions }),
  )
  const valuesRef = useRef(values)
  // The issuing country this card filled in for the guest, while the guest has not changed it.
  const suggestedCountry = useRef<string | null>(null)
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set())
  const [attempted, setAttempted] = useState(false)
  // Only the Save guest press makes the button busy: a draft saved on blur must not swallow the click that caused it.
  const [isConfirming, setIsConfirming] = useState(false)
  const summary = useRef<HTMLDivElement>(null)
  // Scans applied to this card: each one saves the draft, so a reload keeps what the scan filled in.
  const [scans, setScans] = useState(suggestions === undefined ? 0 : 1)
  const saver = useGuestSaver({
    token,
    isLead,
    guestId,
    entryMethod: scans === 0 ? 'typed' : 'scanned',
    asked: form,
  })
  const { saveDraft } = saver
  const countryOptions = useCountryOptions(form.countries, locale)

  useEffect(() => {
    if (saver.state.problem === 'unavailable') onUnavailable()
  }, [saver.state.problem, onUnavailable])

  function update(next: CardValues) {
    valuesRef.current = next
    setValues(next)
  }
  function change(
    field: CardField | 'arrivalOn' | 'departureOn',
    value: string,
  ) {
    const current = valuesRef.current
    // A document is usually from the country of citizenship: suggest it once a document type is chosen, never
    // overwrite what was chosen. Not earlier: a filled issuing country starts a document, and a child with no
    // document would then be asked for its type and number. For the same reason a type cleared again takes the
    // suggested country with it, unless the guest changed it (GR-4).
    if (field === 'documentCountry') suggestedCountry.current = null
    const suggests =
      field === 'documentType' &&
      value !== '' &&
      current.documentCountry === '' &&
      current.citizenship !== ''
    const clears =
      field === 'documentType' &&
      value === '' &&
      suggestedCountry.current !== null &&
      current.documentCountry === suggestedCountry.current
    if (suggests) suggestedCountry.current = current.citizenship
    if (clears) suggestedCountry.current = null
    const country = suggests
      ? { documentCountry: current.citizenship }
      : clears
        ? { documentCountry: '' }
        : {}
    update({ ...current, ...country, [field]: value })
  }
  // After the render that switched the entry method to 'scanned', so the draft is saved as scanned.
  useEffect(() => {
    if (scans > 0) void saveDraft(valuesRef.current)
  }, [scans, saveDraft])

  /** A scan's values replace what the card had; the guest checks each one (they show as touched). */
  function applyScan(scanned: ScanSuggestions) {
    update({ ...valuesRef.current, ...scanned })
    setTouched((previous) => new Set([...previous, ...Object.keys(scanned)]))
    setScans((count) => count + 1)
  }
  function leave(name: string) {
    setTouched((previous) => new Set(previous).add(name))
    void saver.saveDraft(valuesRef.current)
  }

  const group = groupOfCountry(form.countries, values.citizenship)
  const arrival = effectiveArrival(form.stay.arrivalOn, values)
  const context = {
    isMinor: isMinorOnArrival(values.birthDate, arrival),
    documentStarted: documentStarted(values),
  }
  const ask = (field: Exclude<CardField, 'citizenship'>): FieldAsk =>
    group === null ? 'hidden' : askOf(form.rules, group, field, context)

  const errors = useMemo(
    () => shownIssues(saver.state.errors, touched, attempted),
    [saver.state.errors, touched, attempted],
  )
  const warnings = useMemo(
    () => shownIssues(saver.state.warnings, touched, attempted),
    [saver.state.warnings, touched, attempted],
  )
  const errorByField = firstCodeByField(errors)
  const warningByField = firstCodeByField(warnings)
  const inputId = (field: string) =>
    `guest-${isLead ? 'lead' : 'other'}-${field}`

  function messageProps(field: string, baseHint?: ReactNode) {
    const errorCode = errorByField.get(field)
    const warningCode = warningByField.get(field)
    const warning =
      warningCode === undefined
        ? null
        : t('checkHint', { message: issueMessage(t, 'warning', warningCode) })
    return {
      error:
        errorCode === undefined
          ? undefined
          : issueMessage(t, 'error', errorCode),
      hint: warning ?? baseHint,
    }
  }
  function fieldProps(field: string, baseHint?: ReactNode) {
    return { ...messageProps(field, baseHint), id: inputId(field), name: field }
  }
  const requiredOf = (field: Exclude<CardField, 'citizenship'>) =>
    ask(field) === 'required'
  const optionalHint = (field: Exclude<CardField, 'citizenship'>) =>
    ask(field) === 'optional' ? t('hintOptional') : undefined

  async function submit(event: FormEvent) {
    event.preventDefault()
    setAttempted(true)
    setIsConfirming(true)
    const result = await saver.confirm(valuesRef.current)
    setIsConfirming(false)
    if (result === 'confirmed') onConfirmed()
    else if (result === 'errors') summary.current?.focus()
  }

  const nameHint =
    group === null
      ? undefined
      : form.rules[group].nameScript === 'cyrillic'
        ? t('hintCyrillic')
        : t('hintLatin')
  const problem = saver.state.problem
  const listed = [...new Set(errors.map((issue) => issue.field))]

  return (
    <form
      noValidate
      onSubmit={(event) => void submit(event)}
      onBlur={(event) =>
        leave((event.target as HTMLElement).getAttribute('name') ?? '')
      }
      aria-label={isLead ? t('leadTitle') : t('newGuestTitle')}
    >
      <Stack gap="lg">
        {suggestions === undefined ? null : (
          <Notice tone="info">{t('scanSuggested')}</Notice>
        )}
        {form.scanEnabled ? (
          <ScanPanel today={form.today} onFill={applyScan} />
        ) : null}
        <SelectField
          {...fieldProps('citizenship', t('citizenshipHint'))}
          label={t('citizenship')}
          required
          autoComplete="country-name"
          placeholder={t('chooseCountry')}
          options={countryOptions}
          value={values.citizenship}
          onChange={(event) => change('citizenship', event.target.value)}
        />
        {group === null ? null : (
          <>
            <TextField
              {...fieldProps('firstName', nameHint)}
              label={t('firstName')}
              required={requiredOf('firstName')}
              autoComplete="given-name"
              autoCapitalize="words"
              value={values.firstName}
              onChange={(event) => change('firstName', event.target.value)}
            />
            {ask('middleName') === 'hidden' ? null : (
              <TextField
                {...fieldProps(
                  'middleName',
                  group === 'bg' ? t('hintMiddleBg') : nameHint,
                )}
                label={t('middleName')}
                required={requiredOf('middleName')}
                autoCapitalize="words"
                value={values.middleName}
                onChange={(event) => change('middleName', event.target.value)}
              />
            )}
            <TextField
              {...fieldProps('lastName', nameHint)}
              label={t('lastName')}
              required={requiredOf('lastName')}
              autoComplete="family-name"
              autoCapitalize="words"
              value={values.lastName}
              onChange={(event) => change('lastName', event.target.value)}
            />
            <DateField
              {...fieldProps('birthDate')}
              label={t('birthDate')}
              required={requiredOf('birthDate')}
              autoComplete="bday"
              max={form.today}
              value={values.birthDate}
              onChange={(event) => change('birthDate', event.target.value)}
            />
            <RadioGroup
              {...messageProps('sex')}
              id={inputId('sex')}
              name="sex"
              label={t('sex')}
              required={requiredOf('sex')}
              layout="row"
              value={values.sex}
              onChange={(value) => change('sex', value)}
              options={SEX_OPTIONS.map((value) => ({
                value,
                label: value === 'M' ? t('male') : t('female'),
              }))}
            />
            {ask('egn') === 'hidden' ? null : (
              <TextField
                {...fieldProps('egn', t('egnHint'))}
                label={t('egn')}
                required={requiredOf('egn')}
                inputMode="numeric"
                maxLength={10}
                autoComplete="off"
                value={values.egn}
                onChange={(event) => change('egn', event.target.value)}
              />
            )}
            <SelectField
              {...fieldProps(
                'documentType',
                context.isMinor
                  ? t('hintMinorDocument')
                  : optionalHint('documentType'),
              )}
              label={t('documentType')}
              required={requiredOf('documentType')}
              placeholder={t('chooseType')}
              options={DOCUMENT_TYPES.map((value) => ({
                value,
                label: t(
                  value === 'ICA'
                    ? 'docIca'
                    : value === 'PAS'
                      ? 'docPas'
                      : 'docDrl',
                ),
              }))}
              value={values.documentType}
              onChange={(event) => change('documentType', event.target.value)}
            />
            <TextField
              {...fieldProps('documentNumber', t('documentNumberHint'))}
              label={t('documentNumber')}
              required={requiredOf('documentNumber')}
              autoCapitalize="characters"
              autoComplete="off"
              spellCheck={false}
              value={values.documentNumber}
              onChange={(event) => change('documentNumber', event.target.value)}
            />
            <SelectField
              {...fieldProps('documentCountry')}
              label={t('documentCountry')}
              required={requiredOf('documentCountry')}
              placeholder={t('chooseCountry')}
              options={countryOptions}
              value={values.documentCountry}
              onChange={(event) =>
                change('documentCountry', event.target.value)
              }
            />
            <DateField
              {...fieldProps(
                'documentIssuedOn',
                optionalHint('documentIssuedOn'),
              )}
              label={t('documentIssuedOn')}
              required={requiredOf('documentIssuedOn')}
              max={form.today}
              value={values.documentIssuedOn}
              onChange={(event) =>
                change('documentIssuedOn', event.target.value)
              }
            />
            {isLead ? null : (
              <Stack gap="md">
                <Text tone="soft">{t('ownDatesHint')}</Text>
                <Cluster align="start" gap="md">
                  <DateField
                    {...fieldProps('arrivalOn')}
                    label={t('arrivalOn')}
                    min={form.stay.arrivalOn}
                    max={form.stay.departureOn}
                    value={values.arrivalOn}
                    onChange={(event) =>
                      change('arrivalOn', event.target.value)
                    }
                  />
                  <DateField
                    {...fieldProps('departureOn')}
                    label={t('departureOn')}
                    min={form.stay.arrivalOn}
                    max={form.stay.departureOn}
                    value={values.departureOn}
                    onChange={(event) =>
                      change('departureOn', event.target.value)
                    }
                  />
                </Cluster>
              </Stack>
            )}
          </>
        )}
        <div ref={summary} tabIndex={-1} className="check-in-summary">
          {attempted && listed.length > 0 ? (
            <Notice tone="danger" title={t('checkFields')}>
              <ul className="check-in-summary__list">
                {listed.map((field) => (
                  <li key={field}>
                    <a
                      href={`#${inputId(field)}`}
                      onClick={(event) => {
                        event.preventDefault()
                        document.getElementById(inputId(field))?.focus()
                      }}
                    >
                      {labelOf(field, t)}
                    </a>
                  </li>
                ))}
              </ul>
            </Notice>
          ) : null}
        </div>
        {problem === null || problem === 'unavailable' ? null : (
          <Notice tone="danger">{t(PROBLEM_TEXT[problem])}</Notice>
        )}
        <Text size="sm" tone="soft" className="check-in-save-status">
          <span role="status">
            {saver.state.status === 'saving' ? t('saving') : null}
            {saver.state.status === 'saved' ? t('draftSaved') : null}
            {saver.state.status === 'failed' && problem === null
              ? t('draftFailed')
              : null}
          </span>
        </Text>
        <Cluster gap="sm">
          <Button type="submit" variant="primary" isLoading={isConfirming}>
            {t('saveGuest')}
          </Button>
          {onCancel === undefined ? null : (
            <Button variant="quiet" onClick={onCancel}>
              {t('cancel')}
            </Button>
          )}
        </Cluster>
      </Stack>
    </form>
  )
}

const FIELD_LABELS = {
  citizenship: 'citizenship',
  firstName: 'firstName',
  middleName: 'middleName',
  lastName: 'lastName',
  birthDate: 'birthDate',
  sex: 'sex',
  egn: 'egn',
  documentType: 'documentType',
  documentNumber: 'documentNumber',
  documentCountry: 'documentCountry',
  documentIssuedOn: 'documentIssuedOn',
  arrivalOn: 'arrivalOn',
  departureOn: 'departureOn',
} as const

function labelOf(field: string, t: CheckInT): string {
  return Object.hasOwn(FIELD_LABELS, field)
    ? t(FIELD_LABELS[field as keyof typeof FIELD_LABELS])
    : t('leadTitle')
}
