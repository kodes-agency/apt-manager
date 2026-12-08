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
/** `code` is a machine code such as 'egn_invalid'; the form maps it to English or Bulgarian text. */
export interface FieldError {
  readonly field: FieldName
  readonly code: string
}
export type FieldWarning = FieldError

// A form sends '' for a field the guest left alone: that means "not entered", not an empty value.
function blankToUndefined(value: unknown): unknown {
  return typeof value === 'string' && value.trim() === '' ? undefined : value
}

function optionalText<T extends z.ZodType>(inner: T) {
  return z.preprocess(blankToUndefined, inner.optional())
}

const name = z
  .string({ error: 'invalid' })
  .trim()
  .max(MAX_NAME_LENGTH, { error: 'name_too_long' })
const day = z
  .string({ error: 'invalid' })
  .trim()
  .refine(isCalendarDay, { error: 'date_invalid' })
const country = z
  .string({ error: 'invalid' })
  .trim()
  .refine(isCountryCode, { error: 'country_invalid' })

export const identitySchema = z.object({
  firstName: optionalText(name),
  middleName: optionalText(name),
  lastName: optionalText(name),
  birthDate: optionalText(day),
  sex: optionalText(z.enum(SEXES, { error: 'sex_invalid' })),
  citizenship: optionalText(country),
  // Digits only, up to ten: a half-typed number may be saved as a draft; exactly ten is checked on confirm.
  egn: optionalText(
    z
      .string({ error: 'invalid' })
      .trim()
      .regex(/^[0-9]{0,10}$/, { error: 'egn_invalid' }),
  ),
  documentType: optionalText(
    z.enum(DOCUMENT_TYPES, { error: 'document_type_invalid' }),
  ),
  // Shown and stored as the document prints it in the MRZ: upper case, no spaces. Only A-Z and 0-9 pass, which
  // also keeps spreadsheet formulas out of the ЕСТИ CSV (security H1).
  documentNumber: optionalText(
    z
      .string({ error: 'invalid' })
      .overwrite((value) => value.replaceAll(/\s+/g, '').toUpperCase())
      .max(MAX_DOCUMENT_NUMBER_LENGTH, {
        error: 'document_number_too_long',
        abort: true,
      })
      .regex(DOCUMENT_NUMBER_PATTERN, { error: 'document_number_invalid' }),
  ),
  documentCountry: optionalText(country),
  documentIssuedOn: optionalText(day),
})

export type Identity = Readonly<z.output<typeof identitySchema>>

const CODE_FORMAT = /^[a-z][a-z_]*$/
const IDENTITY_FIELD_SET: ReadonlySet<string> = new Set(IDENTITY_FIELDS)

function toFieldError(issue: z.core.$ZodIssue): FieldError {
  const key = issue.path[0]
  return {
    field:
      typeof key === 'string' && IDENTITY_FIELD_SET.has(key)
        ? (key as IdentityField)
        : 'identity',
    // Zod's own wording (with spaces) means no code was set for that case.
    code: CODE_FORMAT.test(issue.message) ? issue.message : 'invalid',
  }
}

/** Checks the structure of an identity (types, lengths, formats of the values given). Unknown keys are dropped. */
export function parseIdentity(
  raw: unknown,
): Result<Identity, readonly FieldError[]> {
  const parsed = identitySchema.safeParse(raw)
  return parsed.success
    ? ok(parsed.data)
    : err(parsed.error.issues.map(toFieldError))
}
