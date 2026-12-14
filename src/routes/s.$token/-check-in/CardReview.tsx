// What a document scan read, as two short lists to check (about the guest, the document), each with an "Edit"
// button that opens that screen of the card. Nothing here is saved as final: the guest still presses "Save guest".
import { Button, FactList, Stack } from '#/ui'
import type { Fact } from '#/ui'
import { formatCardDate } from './card-parts'
import type { CardPart } from './card-parts'
import type { CardField, CardValues } from './form-model'
import type { CheckInT } from './messages'

export interface CardReviewProps {
  readonly t: CheckInT
  readonly values: CardValues
  readonly isLead: boolean
  /** False for a field this guest is not asked for (ЕГН for a foreign guest, for example). */
  readonly isAsked: (field: Exclude<CardField, 'citizenship'>) => boolean
  readonly countryName: (code: string) => string
  readonly onEdit: (part: CardPart) => void
}

const DOCUMENT_TYPE_LABELS = {
  ICA: 'docIca',
  PAS: 'docPas',
  DRL: 'docDrl',
} as const

function documentTypeName(t: CheckInT, value: string): string {
  return Object.hasOwn(DOCUMENT_TYPE_LABELS, value)
    ? t(DOCUMENT_TYPE_LABELS[value as keyof typeof DOCUMENT_TYPE_LABELS])
    : value
}

export function CardReview({
  t,
  values,
  isLead,
  isAsked,
  countryName,
  onEdit,
}: CardReviewProps) {
  const shown = (value: string) => (value === '' ? t('notFilled') : value)
  const name = [values.firstName, values.middleName, values.lastName]
    .filter((part) => part !== '')
    .join(' ')
  const sex =
    values.sex === 'M' ? t('male') : values.sex === 'F' ? t('female') : ''
  const about: Fact[] = [
    { term: t('name'), value: shown(name) },
    { term: t('birthDate'), value: shown(formatCardDate(values.birthDate)) },
    { term: t('sex'), value: shown(sex) },
    ...(isAsked('egn') ? [{ term: t('egn'), value: shown(values.egn) }] : []),
    { term: t('citizenship'), value: shown(countryName(values.citizenship)) },
  ]
  const document: Fact[] = [
    {
      term: t('documentType'),
      value: shown(documentTypeName(t, values.documentType)),
    },
    { term: t('documentNumber'), value: shown(values.documentNumber) },
    {
      term: t('documentCountry'),
      value: shown(countryName(values.documentCountry)),
    },
    ...(isAsked('documentIssuedOn')
      ? [
          {
            term: t('documentIssuedOn'),
            value:
              values.issueDateNotPrinted === 'yes'
                ? t('issueDateNotPrintedShort')
                : shown(formatCardDate(values.documentIssuedOn)),
          },
        ]
      : []),
  ]
  const aboutTitle = isLead ? t('partAbout') : t('partAboutOther')
  const groups = [
    { part: 'about', title: aboutTitle, facts: about },
    { part: 'document', title: t('partDocument'), facts: document },
  ] as const
  return (
    <Stack gap="md">
      {groups.map((group) => (
        <section
          key={group.part}
          className="check-in-review"
          aria-label={group.title}
        >
          <div className="check-in-review__head">
            <span className="check-in-review__title">{group.title}</span>
            <Button
              variant="quiet"
              size="sm"
              aria-label={t('editPartOf', { part: group.title })}
              onClick={() => onEdit(group.part)}
            >
              {t('editPart')}
            </Button>
          </div>
          <FactList facts={group.facts} layout="leaders" />
        </section>
      ))}
    </Stack>
  )
}
