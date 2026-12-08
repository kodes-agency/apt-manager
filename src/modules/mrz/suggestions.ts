// Maps a parsed MRZ to suggestions for the check-in form (names follow `guest.identity_enc`). Every value is a
// suggestion the guest confirms: no check digit covers names, sex or the codes, and the form works typed as well.
import type { CitizenshipGroup } from '#/shared/countries'
import { hasValidEgnChecksum } from '#/shared/egn'
import { MAX_DOCUMENT_NUMBER_LENGTH } from '#/shared/esti-limits'
import { ALPHA3_TO_ALPHA2 } from './alpha3-to-alpha2'
import { expiryDateOf, resolveBirthDate } from './birth-date'
import type { BirthDateWarning } from './birth-date'
import { citizenshipGroup, citizenshipOf } from './citizenship'
import type { CitizenshipWarning } from './citizenship'
import { documentTypeOf } from './document-type'
import type { DocumentTypeCode, DocumentTypeWarning } from './document-type'
import { bulgarianEgnOf, foreignPersonalNumberOf } from './personal-number'
import type { IsoDate, ParsedMrz } from './types'

/** Groups that need a date of issue for ЕСТИ (decision 83). */
const ISSUE_DATE_GROUPS: readonly CitizenshipGroup[] = Object.freeze([
  'bg',
  'eea_ch',
  'oecd',
])

/** Each code is turned into a message (in the guest's language) by the form. */
export type SuggestionWarning =
  | BirthDateWarning
  | CitizenshipWarning
  | DocumentTypeWarning
  | 'notVerified'
  | 'documentNumberTooLong'
  | 'singleName'
  | 'noName'
  | 'nameHardToRead'
  | 'egnMissing'
  | 'egnChecksum'
  | 'issuingCountryUnknown'

export interface CheckInSuggestions {
  /** Bulgarians type Cyrillic names, so their names below are empty and only the Latin hints are filled. */
  readonly needsCyrillicNames: boolean
  readonly firstName: string
  readonly middleName: string
  readonly lastName: string
  readonly latinFirstName: string
  readonly latinMiddleName: string
  readonly latinLastName: string
  /** `YYYY-MM-DD`, or '' when the document does not give it. */
  readonly birthDate: string
  /** 'M' or 'F'; '' when the document says `<` or another letter. */
  readonly sex: '' | 'M' | 'F'
  /** True when the sex is empty: the guest must pick M or F (ЕСТИ takes only those). */
  readonly sexNeedsPrompt: boolean
  /** ISO alpha-2; '' when the document holds no citizenship. */
  readonly citizenship: string
  /** The raw MRZ nationality code. */
  readonly nationalityCode: string
  /** null while the citizenship is unknown (the database never gets 'unknown'). */
  readonly citizenshipGroup: CitizenshipGroup | null
  /** True for bg, eea_ch and oecd; false for other; null while the citizenship is unknown. */
  readonly issueDateRequired: boolean | null
  readonly documentType: DocumentTypeCode
  readonly documentNumber: string
  /** ISO alpha-2 of the issuing country; '' when it has no ISO code. */
  readonly documentCountry: string
  /** Bulgarians only. */
  readonly egn: string
  /** null when there is no ЕГН. */
  readonly egnChecksumOk: boolean | null
  /** A foreigner's check-digit-verified TD3 personal number, for the host's own register only. */
  readonly foreignPersonalNumber: string
  readonly nameMayBeTruncated: boolean
  readonly warnings: readonly SuggestionWarning[]
}

interface NameParts {
  readonly givenNames: readonly string[]
  readonly lastName: string
}

function namesOf(mrz: ParsedMrz): NameParts {
  return {
    givenNames: String(mrz.fields.firstName ?? '')
      .trim()
      .split(/\s+/)
      .filter(Boolean),
    lastName: String(mrz.fields.lastName ?? ''),
  }
}

function sexOf(sex: string | null | undefined): '' | 'M' | 'F' {
  if (sex === 'female') return 'F'
  return sex === 'male' ? 'M' : ''
}

function nameWarnings(
  mrz: ParsedMrz,
  { givenNames, lastName }: NameParts,
): readonly SuggestionWarning[] {
  return [
    ...(lastName && givenNames.length === 0 ? (['singleName'] as const) : []),
    ...(!lastName && givenNames.length === 0 ? (['noName'] as const) : []),
    ...(mrz.nameLineRepaired ? (['nameHardToRead'] as const) : []),
  ]
}

/**
 * Suggestions for the form from one parsed MRZ.
 * @param today the local calendar date: the birth date must be before it (and before the expiry date)
 */
export function suggestCheckIn(
  mrz: ParsedMrz,
  { today }: { readonly today: IsoDate },
): CheckInSuggestions {
  const { fields } = mrz
  const nationalityCode = String(fields.nationality ?? '')
  const citizenship = citizenshipOf(nationalityCode)
  const group = citizenshipGroup(citizenship.alpha3)
  const isBulgarian = citizenship.alpha3 === 'BGR'
  const egn = isBulgarian ? bulgarianEgnOf(mrz) : ''
  const birth = resolveBirthDate({
    yymmdd: fields.birthDate,
    egn,
    expiryDate: expiryDateOf(mrz, today),
    today,
  })
  const names = namesOf(mrz)
  const sex = sexOf(fields.sex)
  const docType = documentTypeOf(fields.documentCode)
  const documentNumber = String(mrz.documentNumber ?? '')
  const documentCountry =
    ALPHA3_TO_ALPHA2[String(fields.issuingState ?? '')] ?? ''
  const warnings: SuggestionWarning[] = [
    ...(mrz.valid ? [] : (['notVerified'] as const)),
    ...(docType.warning ? [docType.warning] : []),
    ...(citizenship.warning ? [citizenship.warning] : []),
    ...(documentNumber.length > MAX_DOCUMENT_NUMBER_LENGTH
      ? (['documentNumberTooLong'] as const)
      : []),
    ...nameWarnings(mrz, names),
    ...(isBulgarian && !egn ? (['egnMissing'] as const) : []),
    ...(egn && !hasValidEgnChecksum(egn) ? (['egnChecksum'] as const) : []),
    ...birth.warnings,
    ...(documentCountry ? [] : (['issuingCountryUnknown'] as const)),
  ]
  return Object.freeze({
    needsCyrillicNames: isBulgarian,
    firstName: isBulgarian ? '' : names.givenNames.join(' '),
    middleName: '',
    lastName: isBulgarian ? '' : names.lastName,
    latinFirstName: names.givenNames[0] ?? '',
    latinMiddleName: names.givenNames.slice(1).join(' '),
    latinLastName: names.lastName,
    birthDate: birth.date,
    sex,
    sexNeedsPrompt: sex === '',
    citizenship: ALPHA3_TO_ALPHA2[citizenship.alpha3] ?? '',
    nationalityCode,
    citizenshipGroup: group,
    issueDateRequired:
      group === null ? null : ISSUE_DATE_GROUPS.includes(group),
    documentType: docType.code,
    documentNumber,
    documentCountry,
    egn,
    egnChecksumOk: egn ? hasValidEgnChecksum(egn) : null,
    foreignPersonalNumber: isBulgarian ? '' : foreignPersonalNumberOf(mrz),
    nameMayBeTruncated: mrz.nameMayBeTruncated,
    warnings: Object.freeze(warnings),
  })
}
