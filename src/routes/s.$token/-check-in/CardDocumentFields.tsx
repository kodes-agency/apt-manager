// The "document" screen of a guest's card: the identity document, and for a guest other than the lead, their own
// dates when they differ from the stay's.
import {
  CheckboxField,
  Cluster,
  DateField,
  SelectField,
  Stack,
  Text,
  TextField,
} from '#/ui'
import { DOCUMENT_TYPES } from '#/modules/check-in'
import type { CheckInFormView } from '#/server/guest/check-in'
import type { CardFields } from './card-fields'

export interface CardDocumentFieldsProps {
  readonly fields: CardFields
  readonly form: CheckInFormView
  readonly isLead: boolean
  readonly onIssueDateNotPrinted: (isNotPrinted: boolean) => void
}

export function CardDocumentFields({
  fields,
  form,
  isLead,
  onIssueDateNotPrinted,
}: CardDocumentFieldsProps) {
  const { t, values, change, fieldProps, isRequired } = fields
  const isIssueDateNotPrinted = values.issueDateNotPrinted === 'yes'
  return (
    <>
      <SelectField
        {...fieldProps(
          'documentType',
          fields.isMinor
            ? t('hintMinorDocument')
            : fields.optionalHint('documentType'),
        )}
        label={t('documentType')}
        required={isRequired('documentType')}
        placeholder={t('chooseType')}
        options={DOCUMENT_TYPES.map((value) => ({
          value,
          label: t(
            value === 'ICA' ? 'docIca' : value === 'PAS' ? 'docPas' : 'docDrl',
          ),
        }))}
        value={values.documentType}
        onChange={(event) => change('documentType', event.target.value)}
      />
      <TextField
        {...fieldProps('documentNumber', t('documentNumberHint'))}
        label={t('documentNumber')}
        required={isRequired('documentNumber')}
        autoCapitalize="characters"
        autoComplete="off"
        spellCheck={false}
        value={values.documentNumber}
        onChange={(event) => change('documentNumber', event.target.value)}
      />
      <SelectField
        {...fieldProps('documentCountry')}
        label={t('documentCountry')}
        required={isRequired('documentCountry')}
        placeholder={t('chooseCountry')}
        options={fields.countryOptions}
        value={values.documentCountry}
        onChange={(event) => change('documentCountry', event.target.value)}
      />
      <DateField
        {...fieldProps(
          'documentIssuedOn',
          fields.optionalHint('documentIssuedOn'),
        )}
        label={t('documentIssuedOn')}
        required={isRequired('documentIssuedOn') && !isIssueDateNotPrinted}
        disabled={isIssueDateNotPrinted}
        max={form.today}
        value={values.documentIssuedOn}
        onChange={(event) => change('documentIssuedOn', event.target.value)}
      />
      {/* Some ID cards print no date of issue; only where the date is asked as required. */}
      {isRequired('documentIssuedOn') || isIssueDateNotPrinted ? (
        <CheckboxField
          id={fields.inputId('issueDateNotPrinted')}
          name="issueDateNotPrinted"
          label={t('issueDateNotPrinted')}
          checked={isIssueDateNotPrinted}
          onChange={(event) => onIssueDateNotPrinted(event.target.checked)}
        />
      ) : null}
      {isLead ? null : <OwnDates fields={fields} stay={form.stay} />}
    </>
  )
}

/** A guest other than the lead may arrive later or leave earlier than the stay. */
function OwnDates({
  fields,
  stay,
}: {
  readonly fields: CardFields
  readonly stay: CheckInFormView['stay']
}) {
  const { t, values, change, fieldProps } = fields
  return (
    <Stack gap="md">
      <Text tone="soft">{t('ownDatesHint')}</Text>
      <Cluster align="start" gap="md">
        <DateField
          {...fieldProps('arrivalOn')}
          label={t('arrivalOn')}
          min={stay.arrivalOn}
          max={stay.departureOn}
          value={values.arrivalOn}
          onChange={(event) => change('arrivalOn', event.target.value)}
        />
        <DateField
          {...fieldProps('departureOn')}
          label={t('departureOn')}
          min={stay.arrivalOn}
          max={stay.departureOn}
          value={values.departureOn}
          onChange={(event) => change('departureOn', event.target.value)}
        />
      </Cluster>
    </Stack>
  )
}
