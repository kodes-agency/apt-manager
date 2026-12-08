// How a scan fills the guest card: which values go into which field, which notices the guest reads, and the dates of
// issue to pick from. Pure. A scan owns every field it can fill: what it did not read comes back as '' and clears the
// field, so a rescan with another document leaves nothing of the first behind (MR-1). Every value is a suggestion:
// the guest checks each field and taps Save guest.
import type { ScanResult } from '#/modules/mrz'
import type { ScanSuggestions } from '../scanner'

export type ScanNotice =
  | 'cyrillic'
  | 'latin'
  | 'truncated'
  | 'nameUnsure'
  | 'sex'
  | 'issueDeduced'
  | 'issueType'
  | 'egnMissing'
  | 'egnChecksum'
  | 'citizenship'
  | 'residencePermit'
  | 'notPassportOrCard'
  | 'issuingCountry'
  | 'birthDate'
  | 'birthYear'
  | 'documentNumber'
  | 'singleName'
  | 'noName'
  | 'notVerified'

/** Every field a scan fills, '' where this scan read nothing. */
export type ScanValues = Readonly<Required<ScanSuggestions>>

export interface ScanFill {
  readonly values: ScanValues
  readonly notices: readonly ScanNotice[]
  /** Two or more dates of issue that fit (around 29 February): the guest picks the printed one. */
  readonly issueChoices: readonly string[]
}

const WARNING_NOTICES: Readonly<
  Record<ScanResult['suggestions']['warnings'][number], ScanNotice>
> = {
  notVerified: 'notVerified',
  residencePermit: 'residencePermit',
  notPassportOrCard: 'notPassportOrCard',
  citizenshipMissing: 'citizenship',
  britishNationalWithoutCitizenship: 'citizenship',
  citizenshipUnknown: 'citizenship',
  documentNumberTooLong: 'documentNumber',
  singleName: 'singleName',
  noName: 'noName',
  nameHardToRead: 'nameUnsure',
  egnMissing: 'egnMissing',
  egnChecksum: 'egnChecksum',
  birthDateIncomplete: 'birthDate',
  birthYearOver120: 'birthYear',
  issuingCountryUnknown: 'issuingCountry',
}

function namesOf({
  suggestions,
  cyrillic,
}: ScanResult): Pick<ScanValues, 'firstName' | 'middleName' | 'lastName'> {
  return {
    firstName: cyrillic?.firstName ?? suggestions.firstName,
    middleName: cyrillic?.middleName ?? '',
    lastName: cyrillic?.lastName ?? suggestions.lastName,
  }
}

function issueOf(result: ScanResult): {
  readonly value: string
  readonly choices: readonly string[]
  readonly notices: readonly ScanNotice[]
} {
  const { status, candidates } = result.issueDate
  const only = candidates.at(0)
  if (status === 'deduced' && only !== undefined)
    return { value: only.date, choices: [], notices: ['issueDeduced'] }
  if (status === 'ambiguous')
    return {
      value: '',
      choices: candidates.map((candidate) => candidate.date),
      notices: [],
    }
  if (status === 'notRequired') return { value: '', choices: [], notices: [] }
  return { value: '', choices: [], notices: ['issueType'] }
}

/** No duplicates, first place kept. */
const unique = <T>(items: readonly T[]): readonly T[] => [...new Set(items)]

export function scanFillOf(result: ScanResult): ScanFill {
  const { suggestions } = result
  const issue = issueOf(result)
  const isBulgarian = result.cyrillic !== null
  const nameNotices: readonly ScanNotice[] = [
    isBulgarian ? 'cyrillic' : 'latin',
    ...(suggestions.nameMayBeTruncated ? (['truncated'] as const) : []),
    ...(result.nameAgreed ? [] : (['nameUnsure'] as const)),
  ]
  return Object.freeze({
    values: Object.freeze({
      citizenship: suggestions.citizenship,
      ...namesOf(result),
      birthDate: suggestions.birthDate,
      sex: suggestions.sex,
      egn: suggestions.egn,
      documentType: suggestions.documentType,
      documentNumber: suggestions.documentNumber,
      documentCountry: suggestions.documentCountry,
      documentIssuedOn: issue.value,
    } satisfies ScanValues),
    notices: unique([
      ...nameNotices,
      ...suggestions.warnings.map((warning) => WARNING_NOTICES[warning]),
      ...(suggestions.sexNeedsPrompt ? (['sex'] as const) : []),
      ...issue.notices,
    ]),
    issueChoices: Object.freeze([...issue.choices]),
  })
}
