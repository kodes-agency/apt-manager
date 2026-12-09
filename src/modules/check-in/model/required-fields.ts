// WHICH FIELDS EACH CITIZENSHIP GROUP MUST GIVE, in one table (architecture 7.2, data model "Check-in and guests").
// ЕСТИ support's answer to owner action O5 changes only this file. Every non-obvious cell below is an assumption.
import type { CitizenshipGroup } from '#/shared/countries'
import type { IdentityField } from './identity'

/**
 * - required: always asked.
 * - required_for_adults: asked unless the guest is under 18 on the arrival day.
 * - recommended: asked, may be left empty, but empty gives a warning so the guest checks it; checked if given.
 * - optional: asked, may be left empty; checked if given.
 * - not_asked: not collected; giving it is an error (data minimisation, decision 25).
 */
export type FieldRequirement =
  'required' | 'required_for_adults' | 'recommended' | 'optional' | 'not_asked'

export type NameScript = 'cyrillic' | 'latin'
/** Citizenship is not in the table: it is asked of everyone and decides the group. */
export type RuleField = Exclude<IdentityField, 'citizenship'>

export interface GroupRules {
  /** Script the names must be written in. */
  readonly nameScript: NameScript
  readonly fields: Readonly<Record<RuleField, FieldRequirement>>
}
export type RequiredFieldsTable = Readonly<Record<CitizenshipGroup, GroupRules>>

// What every group gives. Documents follow decision 24 (optional under 18); the date of issue follows decision 83.
const BASE_FIELDS: Readonly<Record<RuleField, FieldRequirement>> = {
  firstName: 'required',
  middleName: 'not_asked',
  lastName: 'required',
  birthDate: 'required',
  sex: 'required',
  egn: 'not_asked',
  documentType: 'required_for_adults',
  documentNumber: 'required_for_adults',
  documentCountry: 'required_for_adults',
  documentIssuedOn: 'required_for_adults',
}

export const REQUIRED_FIELDS: RequiredFieldsTable = {
  // ASSUMPTION (O5, spec question 1): a Bulgarian child still gives the ЕГН; only the document is skipped.
  //   Spec question 4: Cyrillic names for Bulgarians, as the paper register template says.
  // OWNER QUESTION: the father's name is 'recommended', not 'required': the ЕСТИ MiddleName column is
  //   optional and a naturalised citizen may have none, so a missing one warns instead of blocking the register.
  bg: {
    nameScript: 'cyrillic',
    fields: { ...BASE_FIELDS, middleName: 'recommended', egn: 'required' },
  },
  // ASSUMPTION (O5): EU/EEA/Swiss citizens give the same fields as OECD citizens (the law lists the same data).
  eea_ch: { nameScript: 'latin', fields: BASE_FIELDS },
  oecd: { nameScript: 'latin', fields: BASE_FIELDS },
  // Decision 83: no date of issue is required for other citizens.
  other: {
    nameScript: 'latin',
    fields: { ...BASE_FIELDS, documentIssuedOn: 'optional' },
  },
}

/** How firmly one guest is asked a field, once their age and document are known. */
export type FieldNeed = 'required' | 'recommended' | 'optional' | 'not_asked'

/** What decides the need beyond the table: under 18 on the arrival day, and any document field given yet. */
export interface GuestFacts {
  readonly isMinor: boolean
  readonly hasDocumentData: boolean
}

// A document is identified by these three; a minor who gives any document data must give all of them.
const DOCUMENT_IDENTIFYING_FIELDS: readonly RuleField[] = [
  'documentType',
  'documentNumber',
  'documentCountry',
]

/**
 * Whether this guest must give a field. A minor may give no document at all (decision 24), but a half-given one
 * cannot be exported, so one who starts it must give the identifying parts. The rules and the check-in page both
 * read it from here, so the page never marks a field differently than "Save guest" judges it.
 */
export function fieldNeed(
  rules: GroupRules,
  field: RuleField,
  facts: GuestFacts,
): FieldNeed {
  const requirement = rules.fields[field]
  if (requirement !== 'required_for_adults') return requirement
  if (!facts.isMinor) return 'required'
  return facts.hasDocumentData && DOCUMENT_IDENTIFYING_FIELDS.includes(field)
    ? 'required'
    : 'optional'
}
