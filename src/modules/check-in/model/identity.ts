// The guest's ID fields (the `identity_enc` JSON of docs/data-model.md) and the shape of a field problem.
// The schema checks structure only, so drafts can be saved as they are typed; validate-guest.ts checks the rules.
import { z } from 'zod'
import { isCountryCode } from '#/shared/countries'
import {
  DOCUMENT_NUMBER_PATTERN,
  MAX_DOCUMENT_NUMBER_LENGTH,
  MAX_NAME_LENGTH,
} from '#/shared/esti-limits'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { isCalendarDay } from '#/shared/sofia-time'
import { FIELD_ERROR_CODES } from './code-lists'
import type { FIELD_WARNING_CODES } from './code-lists'

export const DOCUMENT_TYPES = ['ICA', 'PAS', 'DRL'] as const
export const SEXES = ['M', 'F'] as const
export const IDENTITY_FIELDS = [
  'firstName',
  'middleName',
  'lastName',
  'birthDate',
  'sex',
  'citizenship',
  'egn',
  'documentType',
  'documentNumber',
  'documentCountry',
  'documentIssuedOn',
] as const

export type IdentityField = (typeof IDENTITY_FIELDS)[number]
export type DocumentType = (typeof DOCUMENT_TYPES)[number]
export type Sex = (typeof SEXES)[number]

/** Where a problem is shown: an identity field, the dates of a late-added guest, or the whole value. */
export type FieldName = IdentityField | 'arrivalOn' | 'departureOn' | 'identity'
export type FieldErrorCode = (typeof FIELD_ERROR_CODES)[number]
export type FieldWarningCode = (typeof FIELD_WARNING_CODES)[number]
/** `code` is a machine code such as 'egn_invalid'; the form maps it to English or Bulgarian text. */
export interface FieldError {
  readonly field: FieldName
  readonly code: FieldErrorCode
}
export interface FieldWarning {
  readonly field: FieldName
  readonly code: FieldWarningCode
}

/** A Zod message that is one of the error codes, typed so a misspelt or unlisted code fails to compile. */
const code = (value: FieldErrorCode): FieldErrorCode => value

// A form sends '' for a field the guest left alone: that means "not entered", not an empty value.
function blankToUndefined(value: unknown): unknown {
  return typeof value === 'string' && value.trim() === '' ? undefined : value
}

function optionalText<T extends z.ZodType>(inner: T) {
  return z.preprocess(blankToUndefined, inner.optional())
}

const name = z
  .string({ error: code('invalid') })
  .trim()
  .max(MAX_NAME_LENGTH, { error: code('name_too_long') })
const day = z
  .string({ error: code('invalid') })
  .trim()
  .refine(isCalendarDay, { error: code('date_invalid') })
const country = z
  .string({ error: code('invalid') })
  .trim()
  .refine(isCountryCode, { error: code('country_invalid') })

export const identitySchema = z.object({
  firstName: optionalText(name),
  middleName: optionalText(name),
  lastName: optionalText(name),
  birthDate: optionalText(day),
  sex: optionalText(z.enum(SEXES, { error: code('sex_invalid') })),
  citizenship: optionalText(country),
  // Digits only, up to ten: a half-typed number may be saved as a draft; exactly ten is checked on confirm.
  egn: optionalText(
    z
      .string({ error: code('invalid') })
      .trim()
      .regex(/^[0-9]{0,10}$/, { error: code('egn_invalid') }),
  ),
  documentType: optionalText(
    z.enum(DOCUMENT_TYPES, { error: code('document_type_invalid') }),
  ),
  // Shown and stored as the document prints it in the MRZ: upper case, no spaces. Only A-Z and 0-9 pass, which
  // also keeps spreadsheet formulas out of the ЕСТИ CSV.
  documentNumber: optionalText(
    z
      .string({ error: code('invalid') })
      .overwrite((value) => value.replaceAll(/\s+/g, '').toUpperCase())
      .max(MAX_DOCUMENT_NUMBER_LENGTH, {
        error: code('document_number_too_long'),
        abort: true,
      })
      .regex(DOCUMENT_NUMBER_PATTERN, {
        error: code('document_number_invalid'),
      }),
  ),
  documentCountry: optionalText(country),
  documentIssuedOn: optionalText(day),
  // The guest's "my document has no date of issue printed on it" (some EU ID cards print none). It answers the
  // date of issue instead of a made-up date, which is never stored. Not an ID field of its own: ЕСТИ has no column
  // for the date of issue, so it never reaches the export.
  issueDateNotPrinted: optionalText(
    z.literal('yes', { error: code('invalid') }),
  ),
})

export type Identity = Readonly<z.output<typeof identitySchema>>

const IDENTITY_FIELD_SET: ReadonlySet<string> = new Set(IDENTITY_FIELDS)
const ERROR_CODE_SET: ReadonlySet<string> = new Set(FIELD_ERROR_CODES)
const isFieldErrorCode = (value: string): value is FieldErrorCode =>
  ERROR_CODE_SET.has(value)

function toFieldError(issue: z.core.$ZodIssue): FieldError {
  const key = issue.path[0]
  return {
    field:
      typeof key === 'string' && IDENTITY_FIELD_SET.has(key)
        ? (key as IdentityField)
        : 'identity',
    // A message that is not one of the codes is Zod's own wording: no code was set for that case.
    code: isFieldErrorCode(issue.message) ? issue.message : 'invalid',
  }
}

/** Checks the structure of an identity (types, lengths, formats of the values given). Unknown keys are dropped. */
export function parseIdentity(
  raw: unknown,
): Result<Identity, readonly FieldError[]> {
  const parsed = identitySchema.safeParse(raw)
  if (!parsed.success) return err(parsed.error.issues.map(toFieldError))
  // A date given beside "not printed" is the answer; the note beside it would only contradict it.
  if (parsed.data.documentIssuedOn === undefined) return ok(parsed.data)
  const { issueDateNotPrinted: _dropped, ...identity } = parsed.data
  return ok(identity)
}
