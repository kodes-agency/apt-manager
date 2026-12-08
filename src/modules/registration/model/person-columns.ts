// The CSV columns that describe the person: names, personal number, birth date, sex and document. Reads the
// check-in Identity (D6) and checks it again, because it was decrypted from storage. The content builder then
// refuses any cell a spreadsheet could run as a formula (looksLikeFormula), naming the field.
import { isMinorOn } from '#/modules/check-in'
import type { Identity } from '#/modules/check-in'
import {
  DOCUMENT_NUMBER_PATTERN,
  MAX_DOCUMENT_NUMBER_LENGTH,
  MAX_NAME_LENGTH,
} from '#/shared/esti-limits'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { isCalendarDay } from '#/shared/sofia-time'
import { contentIssue, formatDay } from './content-issue'
import type { ContentIssue } from './content-issue'
import type { ChildWithoutDocumentRule } from './open-questions'
import type { EstiContent } from './types'

const EGN_PATTERN = /^\d{10}$/
const COUNTRY_PATTERN = /^[A-Z]{2}$/
const BULGARIA = 'BG'

export type PersonColumns = Pick<
  EstiContent,
  | 'identityNumber'
  | 'firstName'
  | 'middleName'
  | 'lastName'
  | 'birthDate'
  | 'genderTypeCode'
  | 'identityDocumentTypeCode'
  | 'identityDocumentNumber'
  | 'identityDocumentCountryCode'
>
type Names = Pick<PersonColumns, 'firstName' | 'middleName' | 'lastName'>
type DocumentColumns = Pick<
  PersonColumns,
  | 'identityDocumentTypeCode'
  | 'identityDocumentNumber'
  | 'identityDocumentCountryCode'
>

function namesOf(identity: Identity): Result<Names, ContentIssue> {
  const first = (identity.firstName ?? '').trim()
  const middle = (identity.middleName ?? '').trim()
  const last = (identity.lastName ?? '').trim()
  // A guest with one name (mononym) stays blocked: both columns are mandatory (owner question, D16).
  if (first === '') return err(contentIssue('missing_field', 'firstName'))
  if (last === '') return err(contentIssue('missing_field', 'lastName'))
  const tooLong = (
    [
      ['firstName', first],
      ['middleName', middle],
      ['lastName', last],
    ] as const
  ).find(([, value]) => value.length > MAX_NAME_LENGTH)
  if (tooLong) return err(contentIssue('too_long', tooLong[0]))
  return ok({ firstName: first, middleName: middle, lastName: last })
}

/**
 * The ЕГН for Bulgarians only. Check-in never asks a non-Bulgarian for a personal number (ЛНЧ), so none is sent
 * even if one is stored (D16; owner question whether foreign residents should give their ЛНЧ).
 */
function personalNumber(identity: Identity): Result<string, ContentIssue> {
  if (identity.citizenship === undefined)
    return err(contentIssue('missing_field', 'citizenship'))
  if (identity.citizenship !== BULGARIA) return ok('')
  const egn = (identity.egn ?? '').trim()
  if (egn === '') return err(contentIssue('missing_field', 'egn'))
  return EGN_PATTERN.test(egn)
    ? ok(egn)
    : err(contentIssue('invalid_value', 'egn'))
}

function documentColumns(
  identity: Identity,
  isMinor: boolean,
  rule: ChildWithoutDocumentRule,
): Result<DocumentColumns, ContentIssue> {
  const number = (identity.documentNumber ?? '').trim()
  if (identity.documentType === undefined || number === '') {
    if (!isMinor || rule === 'block')
      return err(contentIssue('missing_field', 'document'))
    // Open question (O5): a child without a document keeps the mandatory country column filled.
    return ok({
      identityDocumentTypeCode: '',
      identityDocumentNumber: '',
      identityDocumentCountryCode:
        identity.documentCountry ?? identity.citizenship ?? '',
    })
  }
  if (number.length > MAX_DOCUMENT_NUMBER_LENGTH)
    return err(contentIssue('too_long', 'documentNumber'))
  // Check-in only stores A-Z and 0-9; anything else (a spreadsheet formula) is refused here too (D10).
  if (!DOCUMENT_NUMBER_PATTERN.test(number))
    return err(contentIssue('invalid_value', 'documentNumber'))
  return ok({
    identityDocumentTypeCode: identity.documentType,
    identityDocumentNumber: number,
    identityDocumentCountryCode: identity.documentCountry ?? '',
  })
}

/** Birth date and sex: present and well-formed (the type says M or F, but storage is checked anyway). */
function birthAndSex(
  identity: Identity,
): Result<Pick<PersonColumns, 'birthDate' | 'genderTypeCode'>, ContentIssue> {
  const sex: string | undefined = identity.sex
  if (sex === undefined) return err(contentIssue('missing_field', 'sex'))
  if (sex !== 'M' && sex !== 'F')
    return err(contentIssue('invalid_value', 'sex'))
  const { birthDate } = identity
  if (birthDate === undefined)
    return err(contentIssue('missing_field', 'birthDate'))
  if (!isCalendarDay(birthDate))
    return err(contentIssue('invalid_value', 'birthDate'))
  return ok({ birthDate: formatDay(birthDate), genderTypeCode: sex })
}

/**
 * The person columns. Whether the guest is a minor is worked out from the birth date on `arrivalOn` (the reported
 * arrival day), never read from the stored `is_minor`, which goes stale when the booking moves (L3).
 */
export function personColumns(
  identity: Identity,
  arrivalOn: string,
  rule: ChildWithoutDocumentRule,
): Result<PersonColumns, ContentIssue> {
  const basics = birthAndSex(identity)
  if (!basics.ok) return basics
  // birthAndSex has checked it is a real calendar day; this only narrows the type.
  const { birthDate } = identity
  if (birthDate === undefined)
    return err(contentIssue('missing_field', 'birthDate'))
  const isMinor = isMinorOn(birthDate, arrivalOn)
  const names = namesOf(identity)
  if (!names.ok) return names
  const number = personalNumber(identity)
  if (!number.ok) return number
  const document = documentColumns(identity, isMinor, rule)
  if (!document.ok) return document
  if (!COUNTRY_PATTERN.test(document.value.identityDocumentCountryCode))
    return err(contentIssue('invalid_value', 'documentCountry'))
  return ok({
    ...basics.value,
    ...names.value,
    identityNumber: number.value,
    ...document.value,
  })
}
