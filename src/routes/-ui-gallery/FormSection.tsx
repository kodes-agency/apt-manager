import { useState } from 'react'
import {
  CheckboxField,
  DateField,
  RadioGroup,
  SelectField,
  TextAreaField,
  TextField,
  useT,
} from '#/ui'
import { BothLanguages, GallerySection, Specimen } from './Specimen'
import { galleryMessages } from './gallery-messages'

const COUNTRIES = [
  { value: 'BG', label: 'Bulgaria · България' },
  { value: 'DE', label: 'Germany · Германия' },
  { value: 'GB', label: 'United Kingdom · Обединено кралство' },
]

function FormSample() {
  const t = useT(galleryMessages)
  const [documentType, setDocumentType] = useState('passport')
  return (
    <form className="ui-stack ui-gap-lg" noValidate>
      <TextField
        label={t('surname')}
        hint={t('surnameHint')}
        name="surname"
        autoComplete="family-name"
        required
      />
      <TextField
        label={t('surname')}
        error={t('surnameError')}
        name="surname-error"
        required
      />
      <TextAreaField label={t('surnameHint')} name="notes" rows={3} />
      <DateField label={t('birthDate')} name="birth" required />
      <SelectField
        label={t('nationality')}
        name="country"
        options={COUNTRIES}
        required
      />
      <RadioGroup
        label={t('documentType')}
        name="document"
        value={documentType}
        onChange={setDocumentType}
        layout="row"
        required
        options={[
          { value: 'passport', label: t('passport'), hint: t('passportHint') },
          { value: 'id', label: t('idCard'), hint: t('idCardHint') },
        ]}
      />
      <CheckboxField label={t('rules')} hint={t('rulesHint')} name="rules" />
      <CheckboxField
        label={t('rules')}
        error={t('rulesError')}
        name="rules-error"
        required
      />
    </form>
  )
}

export function FormSection() {
  return (
    <GallerySection title="Forms" kicker="Fields with label, hint and error">
      <Specimen name="Check-in fields, both languages">
        <BothLanguages>{() => <FormSample />}</BothLanguages>
      </Specimen>
      <Specimen name="Disabled and one-time code">
        <div className="gallery-languages">
          <TextField
            label="Booking reference"
            name="ref"
            defaultValue="BX-4471"
            disabled
          />
          <TextField
            label="Code from your authenticator app"
            name="totp"
            width="code"
            inputMode="numeric"
            defaultValue="482915"
          />
        </div>
      </Specimen>
    </GallerySection>
  )
}
