// The list of fields that need attention after a Save guest press: each one a link that opens the field's screen and
// focuses it.
import { Notice } from '#/ui'
import type { CheckInT } from './messages'

export interface CardIssueSummaryProps {
  readonly t: CheckInT
  /** The fields with an error, in order. */
  readonly listed: readonly string[]
  readonly inputId: (field: string) => string
  readonly onShow: (field: string) => void
}

export function CardIssueSummary({
  t,
  listed,
  inputId,
  onShow,
}: CardIssueSummaryProps) {
  return (
    <Notice tone="danger" title={t('checkFields')}>
      <ul className="check-in-summary__list">
        {listed.map((field) => (
          <li key={field}>
            <a
              href={`#${inputId(field)}`}
              onClick={(event) => {
                event.preventDefault()
                onShow(field)
              }}
            >
              {labelOf(field, t)}
            </a>
          </li>
        ))}
      </ul>
    </Notice>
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
