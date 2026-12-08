// The date of issue, worked out from the expiry date in the code lines. The code lines hold no date of issue, but an
// identity document is valid for a number of years from it, to the same calendar day, that the issuing state's law
// sets by the holder's age. Only rules checked in the law are listed (issue-date-rules.ts); for any other document
// the guest is asked. The expiry date is used here on the phone and never stored.
import { ageOn } from '#/shared/age'
import { addDays, compareDays } from '#/shared/sofia-time'
import { expiryDateOf } from './birth-date'
import { issueDaysBefore } from './issue-date-calendar'
import { VALIDITY_RULES } from './issue-date-rules'
import type { DocumentRules, RuleTable, ValidityRule } from './issue-date-rules'
import type { CheckInSuggestions } from './suggestions'
import type { IsoDate, ParsedMrz } from './types'

/** A possible date of issue and the validity in years that leads from it to the expiry date. */
export interface IssueCandidate {
  readonly date: IsoDate
  readonly years: number
}

/**
 * 'deduced': exactly one candidate; 'ambiguous': several, for the guest to pick; 'unknown': none (no rule for the
 * document, or no date fits); 'skipped': the check digits failed, so the expiry date cannot be trusted; 'notRequired':
 * the guest's citizenship does not need it for ЕСТИ.
 */
export type IssueDateStatus =
  'notRequired' | 'skipped' | 'deduced' | 'ambiguous' | 'unknown'

export interface IssueDateSuggestion {
  readonly status: IssueDateStatus
  readonly candidates: readonly IssueCandidate[]
}

// The age band is set on the day of the application (Правилник за издаване на българските лични документи, чл. 16,
// ал. 2), which the code lines do not give either. A document is issued at most 30 days after the application, 45 at
// a consulate (90 before 2019; ЗБЛД чл. 31, ал. 4–5), so an age band fits when it covers the holder's age anywhere in
// that window before the date of issue.
const APPLICATION_LEAD_DAYS = 90

const answer = (
  status: IssueDateStatus,
  candidates: readonly IssueCandidate[] = [],
): IssueDateSuggestion =>
  Object.freeze({ status, candidates: Object.freeze(candidates) })

/** Was a document issued on `issueDate` under the rule, and may the holder have applied for it in its age band? */
function ruleFits(
  band: ValidityRule,
  birthDate: string,
  issueDate: string,
): boolean {
  if (
    (band.issuedFrom && issueDate < band.issuedFrom) ||
    (band.issuedTo && issueDate > band.issuedTo)
  )
    return false
  if (!birthDate) return true
  return (
    ageOn(birthDate, addDays(issueDate, -APPLICATION_LEAD_DAYS)) <
      band.belowAge && ageOn(birthDate, issueDate) >= band.fromAge
  )
}

export interface DeduceInput {
  readonly issuingState: string
  readonly nationality: string
  readonly documentCode: string
  /** ISO, '' when unknown: every age band is then possible. */
  readonly birthDate: string
  /** ISO, '' when unknown: the answer is then 'unknown'. */
  readonly expiryDate: string
  readonly today: IsoDate
}

function rulesFor(
  rules: RuleTable,
  issuingState: string,
  documentCode: string,
): DocumentRules | null {
  const stateRules = Object.hasOwn(rules, issuingState)
    ? rules[issuingState]
    : undefined
  return stateRules && Object.hasOwn(stateRules, documentCode)
    ? (stateRules[documentCode] ?? null)
    : null
}

/**
 * The date of issue of a document from its expiry date: every day that the issuing state's rules lead from to the
 * expiry date, that is after the birth date and not in the future, and whose age band fits the holder.
 * A state's rules are for its own citizens' identity cards and passports, so they hold only when the holder's
 * nationality is the issuing state. That also guards the codes, which no check digit covers: a residence permit
 * misread as an identity card would need its nationality misread too before a citizen's rule applied.
 * Never returns 'notRequired' or 'skipped'.
 */
export function deduceIssueDate(
  input: DeduceInput,
  rules: RuleTable = VALIDITY_RULES,
): IssueDateSuggestion {
  const {
    issuingState,
    nationality,
    documentCode,
    birthDate,
    expiryDate,
    today,
  } = input
  const documentRules = rulesFor(rules, issuingState, documentCode)
  if (!documentRules || nationality !== issuingState || !expiryDate)
    return answer('unknown')
  if (documentRules.cappedExpiries.includes(expiryDate))
    return answer('unknown')
  const found = documentRules.bands.flatMap((band) =>
    issueDaysBefore(expiryDate, band.years)
      .filter(
        (date) =>
          date <= today &&
          (!birthDate || date > birthDate) &&
          ruleFits(band, birthDate, date),
      )
      .map((date): IssueCandidate =>
        Object.freeze({ date, years: band.years }),
      ),
  )
  const firstByDate = new Map(
    [...found].reverse().map((candidate) => [candidate.date, candidate]),
  )
  const candidates = [...firstByDate.values()].sort((a, b) =>
    compareDays(a.date, b.date),
  )
  if (candidates.length === 0) return answer('unknown')
  return answer(candidates.length === 1 ? 'deduced' : 'ambiguous', candidates)
}

/** An MRZ code with its trailing `<` fillers dropped. */
const codeOf = (value: string | null | undefined): string =>
  String(value ?? '').replace(/<+$/, '')

/**
 * The date of issue to show for a parsed MRZ: none when the citizenship does not need it for ЕСТИ, none when the
 * check digits failed (the expiry date may be misread), otherwise worked out from the expiry date.
 * @param suggestions from `suggestCheckIn` for the same reading and day
 */
export function suggestIssueDate(
  mrz: ParsedMrz,
  suggestions: Pick<CheckInSuggestions, 'issueDateRequired' | 'birthDate'>,
  today: IsoDate,
  rules: RuleTable = VALIDITY_RULES,
): IssueDateSuggestion {
  if (suggestions.issueDateRequired === false) return answer('notRequired')
  if (!mrz.valid) return answer('skipped')
  return deduceIssueDate(
    {
      issuingState: codeOf(mrz.fields.issuingState),
      nationality: codeOf(mrz.fields.nationality),
      documentCode: codeOf(mrz.fields.documentCode),
      birthDate: suggestions.birthDate,
      expiryDate: expiryDateOf(mrz, today),
      today,
    },
    rules,
  )
}
