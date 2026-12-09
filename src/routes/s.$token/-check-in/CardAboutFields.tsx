// The "about" screen of a guest's card: citizenship first, then who the guest is, as the citizenship group asks.
import { DateField, RadioGroup, SelectField, TextField } from '#/ui'
import { SEXES } from '#/modules/check-in'
import type { CardFields } from './card-fields'

export interface CardAboutFieldsProps {
  readonly fields: CardFields
  /** Today in Sofia: the latest birth date there can be. */
  readonly today: string
  /** The hint under the name fields: the script the group's names are written in. */
  readonly nameHint: string | undefined
}

export function CardAboutFields({
  fields,
  today,
  nameHint,
}: CardAboutFieldsProps) {
  const { t, values, change, fieldProps, isRequired } = fields
  return (
    <>
      <SelectField
        {...fieldProps('citizenship', t('citizenshipHint'))}
        label={t('citizenship')}
        required
        autoComplete="country-name"
        placeholder={t('chooseCountry')}
        options={fields.countryOptions}
        value={values.citizenship}
        onChange={(event) => change('citizenship', event.target.value)}
      />
      {fields.group === null ? null : (
        <>
          <TextField
            {...fieldProps('firstName', nameHint)}
            label={t('firstName')}
            required={isRequired('firstName')}
            autoComplete="given-name"
            autoCapitalize="words"
            value={values.firstName}
            onChange={(event) => change('firstName', event.target.value)}
          />
          {fields.ask('middleName') === 'hidden' ? null : (
            <TextField
              {...fieldProps(
                'middleName',
                fields.group === 'bg' ? t('hintMiddleBg') : nameHint,
              )}
              label={t('middleName')}
              required={isRequired('middleName')}
              autoCapitalize="words"
              value={values.middleName}
              onChange={(event) => change('middleName', event.target.value)}
            />
          )}
          <TextField
            {...fieldProps('lastName', nameHint)}
            label={t('lastName')}
            required={isRequired('lastName')}
            autoComplete="family-name"
            autoCapitalize="words"
            value={values.lastName}
            onChange={(event) => change('lastName', event.target.value)}
          />
          <DateField
            {...fieldProps('birthDate')}
            label={t('birthDate')}
            required={isRequired('birthDate')}
            autoComplete="bday"
            max={today}
            value={values.birthDate}
            onChange={(event) => change('birthDate', event.target.value)}
          />
          <RadioGroup
            {...fields.messageProps('sex')}
            id={fields.inputId('sex')}
            name="sex"
            label={t('sex')}
            required={isRequired('sex')}
            layout="row"
            value={values.sex}
            onChange={(value) => change('sex', value)}
            options={SEXES.map((value) => ({
              value,
              label: value === 'M' ? t('male') : t('female'),
            }))}
          />
          {fields.ask('egn') === 'hidden' ? null : (
            <TextField
              {...fieldProps('egn', t('egnHint'))}
              label={t('egn')}
              required={isRequired('egn')}
              inputMode="numeric"
              maxLength={10}
              autoComplete="off"
              value={values.egn}
              onChange={(event) => change('egn', event.target.value)}
            />
          )}
        </>
      )}
    </>
  )
}
