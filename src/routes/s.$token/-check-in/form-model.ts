// The check-in card as the page holds it: plain strings per field, which fields the citizenship group asks, and what
// is sent to the server. Pure (no React), so it is unit-tested. The server still validates everything again.
import { isMinorOn } from '#/modules/check-in'
import { isCalendarDay } from '#/shared/sofia-time'
import type { CheckInFormView, CountryView } from '#/server/guest/check-in'

export const CARD_FIELDS = [
  'citizenship',
  'firstName',
  'middleName',
  'lastName',
  'birthDate',
  'sex',
  'egn',
  'documentType',
  'documentNumber',
  'documentCountry',
  'documentIssuedOn',
] as const
export type CardField = (typeof CARD_FIELDS)[number]
export type OwnDateField = 'arrivalOn' | 'departureOn'
/** Every input of a guest card; empty string = not given. */
export type CardValues = Readonly<Record<CardField | OwnDateField, string>>

export type CitizenshipGroup = CountryView['group']
export type Rules = CheckInFormView['rules']

/** How a field shows on the card once the group is known. */
export type FieldAsk = 'required' | 'optional' | 'recommended' | 'hidden'

const DOCUMENT_FIELDS = [
  'documentType',
  'documentNumber',
  'documentCountry',
  'documentIssuedOn',
] as const
const DOCUMENT_IDENTIFYING = [
  'documentType',
  'documentNumber',
  'documentCountry',
] as const

export const EMPTY_CARD: CardValues = {
  citizenship: '',
  firstName: '',
  middleName: '',
  lastName: '',
  birthDate: '',
  sex: '',
  egn: '',
  documentType: '',
  documentNumber: '',
  documentCountry: '',
  documentIssuedOn: '',
  arrivalOn: '',
  departureOn: '',
}

/** A card with the given values (a scan's suggestions, a draft's names) over an empty one. */
export function cardWith(values: Partial<CardValues>): CardValues {
  return { ...EMPTY_CARD, ...values }
}

export function groupOfCountry(
  countries: readonly CountryView[],
  code: string,
): CitizenshipGroup | null {
  return countries.find((country) => country.code === code)?.group ?? null
}

/** Under age on the arrival day (the module's rule); false while the birth date is missing or not a real day. */
export function isMinorOnArrival(
  birthDate: string,
  arrivalOn: string,
): boolean {
  if (!isCalendarDay(birthDate) || !isCalendarDay(arrivalOn)) return false
  return isMinorOn(birthDate, arrivalOn)
}

/** The guest's own arrival day if they gave a valid one, else the stay's. */
export function effectiveArrival(
  stayArrival: string,
  values: CardValues,
): string {
  return isCalendarDay(values.arrivalOn) ? values.arrivalOn : stayArrival
}

/**
 * Whether a field is asked, and how firmly. A minor may leave the document out, but one who gives part of it must
 * give the identifying parts (type, number, country), as the server's rules say.
 */
export function askOf(
  rules: Rules,
  group: CitizenshipGroup,
  field: Exclude<CardField, 'citizenship'>,
  context: { readonly isMinor: boolean; readonly documentStarted: boolean },
): FieldAsk {
  if (!isAsked(rules, group, field)) return 'hidden'
  const requirement = rules[group].fields[field]
  switch (requirement) {
    case 'required':
    case 'recommended':
    case 'optional':
      return requirement
    case 'not_asked':
      return 'hidden'
    case 'required_for_adults': {
      if (!context.isMinor) return 'required'
      const needed =
        context.documentStarted &&
        (DOCUMENT_IDENTIFYING as readonly string[]).includes(field)
      return needed ? 'required' : 'optional'
    }
  }
}

/** Whether the group is asked the field at all; a field not asked is hidden on the card and never sent. */
export function isAsked(
  rules: Rules,
  group: CitizenshipGroup,
  field: Exclude<CardField, 'citizenship'>,
): boolean {
  return rules[group].fields[field] !== 'not_asked'
}

/** Which fields the card asks: the server's table and the countries' groups. */
export interface PayloadRules {
  readonly rules: Rules
  readonly countries: readonly CountryView[]
}

/** Whether any document field has been filled in. */
export function documentStarted(values: CardValues): boolean {
  return DOCUMENT_FIELDS.some((field) => values[field].trim() !== '')
}

/**
 * What the server gets as the guest's card: given fields only, trimmed, and none the citizenship group is not asked
 * (hidden on the card, so a value left there by an earlier scan can never block saving). While the citizenship is
 * unknown every given field goes. The guest's own dates travel apart.
 */
export function identityPayload(
  values: CardValues,
  { rules, countries }: PayloadRules,
): Record<string, string> {
  const group = groupOfCountry(countries, values.citizenship.trim())
  const sent = CARD_FIELDS.filter(
    (field) =>
      field === 'citizenship' || group === null || isAsked(rules, group, field),
  )
  return Object.fromEntries(
    sent
      .map((field) => [field, values[field].trim()] as const)
      .filter(([, value]) => value !== ''),
  )
}

/** True when nothing has been typed yet, so there is nothing to save. */
export function isBlank(values: CardValues): boolean {
  return Object.values(values).every((value) => value.trim() === '')
}

/** The guest's own dates as the server wants them: null for "the whole stay". */
export function ownDates(values: CardValues): {
  readonly arrivalOn: string | null
  readonly departureOn: string | null
} {
  return {
    arrivalOn: values.arrivalOn.trim() || null,
    departureOn: values.departureOn.trim() || null,
  }
}

export interface Issue {
  readonly field: string
  readonly code: string
}

/** The first code per field, for showing one message under each. */
export function firstCodeByField(
  issues: readonly Issue[],
): ReadonlyMap<string, string> {
  const byField = new Map<string, string>()
  for (const issue of issues)
    if (!byField.has(issue.field)) byField.set(issue.field, issue.code)
  return byField
}

/**
 * The issues worth showing now. While the guest is typing only fields they have left are shown, and "required" waits
 * for the Save guest press (`attempted`), so a half-filled card is not covered in red.
 */
export function shownIssues(
  issues: readonly Issue[],
  touched: ReadonlySet<string>,
  attempted: boolean,
): readonly Issue[] {
  if (attempted) return issues
  return issues.filter(
    (issue) => touched.has(issue.field) && issue.code !== 'required',
  )
}

export interface GuestNamesView {
  readonly firstName: string | null
  readonly middleName: string | null
  readonly lastName: string | null
}

/** A guest's names in one line, or null when none were entered yet. */
export function displayName(names: GuestNamesView | null): string | null {
  if (names === null) return null
  const text = [names.firstName, names.middleName, names.lastName]
    .filter((part): part is string => part !== null && part !== '')
    .join(' ')
  return text === '' ? null : text
}
