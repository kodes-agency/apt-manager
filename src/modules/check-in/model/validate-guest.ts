// The check-in rules for one guest: what must be filled in, in which script, and which values are impossible.
// Errors block "Save guest"; warnings only ask the guest to double-check. Pure: dates come in through the context.
import { citizenshipGroupOf } from '#/shared/countries'
import type { CitizenshipGroup } from '#/shared/countries'
import {
  egnBirthDate,
  egnSex,
  hasValidEgnChecksum,
  isEgnFormat,
} from '#/shared/egn'
import { ageOn } from '#/shared/age'
import { compareDays } from '#/shared/sofia-time'
import { isMinorOn } from './calendar'
import { validateGuestDates } from './guest-dates'
import type { GuestOwnDates, StayDates } from './guest-dates'
import { IDENTITY_FIELDS, parseIdentity } from './identity'
import type {
  FieldError,
  FieldErrorCode,
  FieldWarning,
  FieldWarningCode,
  Identity,
  IdentityField,
} from './identity'
import { REQUIRED_FIELDS } from './required-fields'
import type {
  GroupRules,
  NameScript,
  RequiredFieldsTable,
  RuleField,
} from './required-fields'

export interface ValidationContext {
  /** The day this guest arrives (their own arrival date if they have one, else the stay's). */
  readonly arrivalOn: string
  /** The current Sofia day: documents and births cannot be after it. */
  readonly today: string
  /** Defaults to the table in required-fields.ts; a parameter so tests (and ЕСТИ's answer) can swap it. */
  readonly rules?: RequiredFieldsTable
  /**
   * The stay's dates, for a guest added later with their own dates (decision 81): when given, own dates outside
   * the stay (or with no night left) are errors, so "Save guest" refuses them. `arrivalOn` above must then be the
   * guest's effective arrival (effectiveGuestDates(stayDates, ownDates).arrivalOn).
   */
  readonly stayDates?: StayDates
  readonly ownDates?: GuestOwnDates
}
export interface GuestValidation {
  readonly errors: readonly FieldError[]
  readonly warnings: readonly FieldWarning[]
}

/** Older than this on the arrival day is almost surely a typo, so the guest is asked to check. */
const IMPLAUSIBLE_AGE = 110
const NAME_FIELDS = ['firstName', 'middleName', 'lastName'] as const
const DOCUMENT_FIELDS = [
  'documentType',
  'documentNumber',
  'documentCountry',
  'documentIssuedOn',
] as const
// A document is identified by these three; a minor who gives any document data must give all of them.
const DOCUMENT_IDENTIFYING_FIELDS = [
  'documentType',
  'documentNumber',
  'documentCountry',
] as const

// Letters of one script, joined by single separators: space, apostrophes, full stop, hyphen. No stray edges.
const SEPARATORS = String.raw`[ '’.-]`
function namePattern(script: string): RegExp {
  const letters = String.raw`[\p{Script=${script}}\p{M}]`
  return new RegExp(`^${letters}+(?:${SEPARATORS}+${letters}+)*$`, 'u')
}
const NAME_PATTERNS: Readonly<Record<NameScript, RegExp>> = {
  cyrillic: namePattern('Cyrillic'),
  latin: namePattern('Latin'),
}
const NAME_ERROR_CODES: Readonly<Record<NameScript, FieldErrorCode>> = {
  cyrillic: 'name_not_cyrillic',
  latin: 'name_not_latin',
}
const PLAIN_LATIN = /^[A-Za-z '’.-]*$/

const issue = (field: IdentityField, code: FieldErrorCode): FieldError => ({
  field,
  code,
})
const warning = (
  field: IdentityField,
  code: FieldWarningCode,
): FieldWarning => ({ field, code })

const RULE_FIELDS: readonly RuleField[] = IDENTITY_FIELDS.filter(
  (f): f is RuleField => f !== 'citizenship',
)

function requirementErrors(
  identity: Identity,
  rules: GroupRules,
  isMinor: boolean,
): readonly FieldError[] {
  const hasDocumentData = DOCUMENT_FIELDS.some((f) => identity[f] !== undefined)
  return RULE_FIELDS.flatMap((field) => {
    const requirement = rules.fields[field]
    const given = identity[field] !== undefined
    if (requirement === 'not_asked')
      return given ? [issue(field, 'not_allowed')] : []
    if (given) return []
    if (requirement === 'required') return [issue(field, 'required')]
    if (requirement !== 'required_for_adults') return []
    if (!isMinor) return [issue(field, 'required')]
    // A minor may have no document at all, but a half-given one cannot be exported.
    const mustCompleteDocument =
      hasDocumentData &&
      (DOCUMENT_IDENTIFYING_FIELDS as readonly string[]).includes(field)
    return mustCompleteDocument ? [issue(field, 'required')] : []
  })
}

/** A 'recommended' field left empty does not block; the guest is only asked to check it. */
function requirementWarnings(
  identity: Identity,
  rules: GroupRules,
): readonly FieldWarning[] {
  return RULE_FIELDS.filter(
    (field) =>
      rules.fields[field] === 'recommended' && identity[field] === undefined,
  ).map((field) => warning(field, 'recommended_missing'))
}

function nameErrors(
  identity: Identity,
  script: NameScript,
): readonly FieldError[] {
  return NAME_FIELDS.flatMap((field) => {
    const value = identity[field]
    return value !== undefined && !NAME_PATTERNS[script].test(value)
      ? [issue(field, NAME_ERROR_CODES[script])]
      : []
  })
}

function nameWarnings(
  identity: Identity,
  script: NameScript,
): readonly FieldWarning[] {
  if (script !== 'latin') return []
  // ЕСТИ may not accept diacritics (spec question 4); the MRZ spelling would be safe, so ask the guest to check.
  return NAME_FIELDS.flatMap((field) => {
    const value = identity[field]
    return value !== undefined &&
      NAME_PATTERNS.latin.test(value) &&
      !PLAIN_LATIN.test(value)
      ? [warning(field, 'name_has_diacritics')]
      : []
  })
}

function egnErrors(identity: Identity): readonly FieldError[] {
  return identity.egn !== undefined && !isEgnFormat(identity.egn)
    ? [issue('egn', 'egn_invalid')]
    : []
}

// Only a well-formed ЕГН is cross-checked, and only as warnings: real documents carry odd numbers.
function egnWarnings(identity: Identity): readonly FieldWarning[] {
  const { egn, birthDate, sex } = identity
  if (egn === undefined || !isEgnFormat(egn)) return []
  const encodedBirth = egnBirthDate(egn)
  return [
    ...(hasValidEgnChecksum(egn)
      ? []
      : [warning('egn', 'egn_checksum_mismatch')]),
    ...(encodedBirth === null
      ? [warning('egn', 'egn_birth_date_unreadable')]
      : []),
    ...(encodedBirth !== null &&
    birthDate !== undefined &&
    birthDate !== encodedBirth
      ? [warning('birthDate', 'egn_birth_date_mismatch')]
      : []),
    ...(sex !== undefined && sex !== egnSex(egn)
      ? [warning('sex', 'egn_sex_mismatch')]
      : []),
  ]
}

function dateErrors(identity: Identity, today: string): readonly FieldError[] {
  const { birthDate, documentIssuedOn } = identity
  return [
    ...(birthDate !== undefined && compareDays(birthDate, today) > 0
      ? [issue('birthDate', 'birth_date_in_future')]
      : []),
    ...(documentIssuedOn !== undefined &&
    compareDays(documentIssuedOn, today) > 0
      ? [issue('documentIssuedOn', 'issued_on_in_future')]
      : []),
    ...(birthDate !== undefined &&
    documentIssuedOn !== undefined &&
    compareDays(documentIssuedOn, birthDate) < 0
      ? [issue('documentIssuedOn', 'issued_before_birth')]
      : []),
  ]
}

function ageWarnings(
  identity: Identity,
  arrivalOn: string,
): readonly FieldWarning[] {
  return identity.birthDate !== undefined &&
    ageOn(identity.birthDate, arrivalOn) > IMPLAUSIBLE_AGE
    ? [warning('birthDate', 'birth_date_implausible')]
    : []
}

function groupOf(identity: Identity): CitizenshipGroup | null {
  return identity.citizenship === undefined
    ? null
    : citizenshipGroupOf(identity.citizenship)
}

/** The verdict plus the facts derived on the way, which the guest row keeps readable. */
export interface GuestAssessment extends GuestValidation {
  /** The parsed identity (trimmed, normalised), or null when the input is structurally invalid. */
  readonly identity: Identity | null
  /** Null while citizenship is missing or the input is structurally invalid. */
  readonly citizenshipGroup: CitizenshipGroup | null
  readonly isMinor: boolean
}

const STRUCTURE_FAILED = {
  identity: null,
  warnings: [],
  citizenshipGroup: null,
  isMinor: false,
} as const

/**
 * Checks one guest against the rules of their citizenship group. `input` may be anything (it arrives from the
 * phone and again on the server): structure problems come back as errors before any rule runs. Without
 * citizenship only that is asked for, because the group decides every other rule.
 */
export function assessGuest(
  input: unknown,
  context: ValidationContext,
): GuestAssessment {
  compareDays(context.arrivalOn, context.today) // throws if either is not a real day: a bug in the caller
  const parsed = parseIdentity(input)
  if (!parsed.ok) return { ...STRUCTURE_FAILED, errors: parsed.error }
  const identity = parsed.value
  const citizenshipGroup = groupOf(identity)
  const isMinor =
    identity.birthDate !== undefined &&
    isMinorOn(identity.birthDate, context.arrivalOn)
  if (citizenshipGroup === null) {
    return {
      ...STRUCTURE_FAILED,
      identity,
      isMinor,
      errors: [issue('citizenship', 'required')],
    }
  }

  const rules = (context.rules ?? REQUIRED_FIELDS)[citizenshipGroup]
  return {
    identity,
    citizenshipGroup,
    isMinor,
    errors: [
      ...requirementErrors(identity, rules, isMinor),
      ...nameErrors(identity, rules.nameScript),
      ...egnErrors(identity),
      ...dateErrors(identity, context.today),
      ...(context.stayDates === undefined
        ? []
        : validateGuestDates(context.stayDates, context.ownDates ?? {})),
    ],
    warnings: [
      ...requirementWarnings(identity, rules),
      ...nameWarnings(identity, rules.nameScript),
      ...egnWarnings(identity),
      ...ageWarnings(identity, context.arrivalOn),
    ],
  }
}

/** The errors and warnings for one guest (see assessGuest). */
export function validateGuest(
  input: unknown,
  context: ValidationContext,
): GuestValidation {
  const { errors, warnings } = assessGuest(input, context)
  return { errors, warnings }
}
