// Pure (no DOM): the date of issue, worked out from the expiry date in the code lines. The code lines hold no date of
// issue, but an identity document is valid for a number of years from it, to the same calendar day, that the issuing
// state's law sets by the holder's age. Only rules checked in the law are listed (VALIDITY_RULES); for any other
// document the guest is asked. Sources and open points: docs/research/bg-document-validity.md.
import { issueDateContext } from './pipeline.js'

/**
 * @typedef {{ date: string, years: number }} IssueCandidate a possible date of issue (DD.MM.YYYY) and the validity
 *   in years that leads from it to the expiry date
 * @typedef {{ status: 'notRequired' | 'skipped' | 'deduced' | 'ambiguous' | 'unknown',
 *   candidates: ReadonlyArray<IssueCandidate> }} IssueDate 'deduced': exactly one candidate; 'ambiguous': several,
 *   for the guest to check; 'unknown': none (no rule for the document, or no date fits); 'skipped': the check digits
 *   failed, so the expiry date cannot be trusted; 'notRequired': the guest's citizenship does not need it for ЕСТИ
 * @typedef {{ fromAge: number, belowAge: number, years: number, issuedFrom?: string, issuedTo?: string }} ValidityRule
 *   `years` of validity for a holder aged fromAge ≤ age < belowAge on the day of the application, for documents
 *   issued from issuedFrom to issuedTo (ISO dates, both included; no bound when left out)
 * @typedef {{ bands: ReadonlyArray<ValidityRule>, cappedExpiries: ReadonlyArray<string> }} DocumentRules
 *   cappedExpiries: expiry dates (ISO) a law may have printed instead of the validity years, which give no date
 * @typedef {Readonly<Record<string, Readonly<Record<string, Readonly<DocumentRules>>>>>} RuleTable issuing state
 *   (MRZ code) → document code (MRZ, fillers dropped) → rules
 */

// The age band is set on the day of the application (Правилник за издаване на българските лични документи, чл. 16,
// ал. 2), which the code lines do not give either. A document is issued at most 30 days after the application, 45 at
// a consulate (90 before 2019; ЗБЛД чл. 31, ал. 4–5), so an age band fits when it covers the holder's age anywhere in
// that window before the date of issue.
const APPLICATION_LEAD_DAYS = 90

const NONE = Object.freeze([])
const rule = (fields) => Object.freeze(fields)

// Bulgarian ID cards (ЗБЛД чл. 30). Not listed: the 12-month card for someone whose fingerprints cannot be taken for
// the time being (чл. 30, ал. 2). Listing it would make every card in its last year ambiguous; such a rare card gets
// a wrong date here, which the guest corrects when confirming.
const BG_ID_CARD = Object.freeze({
  bands: Object.freeze([
    // issued until 16.06.2024 (чл. 30, ал. 2 as in force 1999–2025); from 58 these cards had no end date
    rule({ fromAge: 14, belowAge: 18, years: 4, issuedTo: '2024-06-16' }),
    rule({ fromAge: 18, belowAge: 58, years: 10, issuedTo: '2024-06-16' }),
    // issued from 17.06.2024 (Правилник § 11, ДВ 46/2024; чл. 30, ал. 1 since ДВ 52/2025); from 70, 30 years on request
    rule({ fromAge: 14, belowAge: 18, years: 4, issuedFrom: '2024-06-17' }),
    rule({ fromAge: 18, belowAge: Infinity, years: 10, issuedFrom: '2024-06-17' }),
    rule({ fromAge: 70, belowAge: Infinity, years: 30, issuedFrom: '2024-06-17' }),
  ]),
  // Cards without fingerprints end on 02.08.2031 at the latest (§ 24, ал. 2 ПЗР, ДВ 65/2023). A card printed with that
  // date instead of its 10 years cannot be told from one issued on 02.08.2021.
  cappedExpiries: Object.freeze(['2031-08-02']),
})

// Bulgarian passports (ЗБЛД чл. 36). Not listed, as for ID cards: up to 12 months without fingerprints (ал. 3).
const BG_PASSPORT = Object.freeze({
  bands: Object.freeze([
    // 5 years at any age (ал. 1; kept by § 25 ПЗР, ДВ 65/2023, until 10-year passports can be made) ...
    rule({ fromAge: 0, belowAge: Infinity, years: 5 }),
    // ... and 10 years for adults who ask, from the new model. Its start (27.04.2026) is from news reports only: an
    // earlier real start leaves earlier 10-year passports 'unknown', never wrong.
    rule({ fromAge: 18, belowAge: Infinity, years: 10, issuedFrom: '2026-04-27' }),
  ]),
  cappedExpiries: NONE,
})

/** @type {RuleTable} */
export const VALIDITY_RULES = Object.freeze({ BGR: Object.freeze({ ID: BG_ID_CARD, P: BG_PASSPORT }) })

const answer = (status, candidates = NONE) => Object.freeze({ status, candidates })
const NOT_REQUIRED = answer('notRequired')
const SKIPPED = answer('skipped')

const isLeap = (year) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
const pad = (value) => String(value).padStart(2, '0')
const iso = (year, month, day) => `${year}-${pad(month)}-${pad(day)}`
const display = (isoDate) => isoDate.split('-').reverse().join('.')

/** ISO date `days` days after `isoDate` (UTC calendar arithmetic). */
function addDays(isoDate, days) {
  const [year, month, day] = isoDate.split('-').map(Number)
  const shifted = new Date(Date.UTC(year, month - 1, day + days))
  return iso(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, shifted.getUTCDate())
}

/** Whole years from `birthDate` to `day` (ISO dates). */
function ageOn(birthDate, day) {
  const years = Number(day.slice(0, 4)) - Number(birthDate.slice(0, 4))
  return day.slice(5) < birthDate.slice(5) ? years - 1 : years
}

/**
 * Days whose anniversary `years` years later is the expiry date. Usually the same day; an anniversary of 29 February
 * in a common year falls on 28 February or 1 March, so those expiry dates may also come from a 29 February.
 */
function issueDaysBefore(expiryDate, years) {
  const [year, month, day] = expiryDate.split('-').map(Number)
  const issueYear = year - years
  const leapDay = iso(issueYear, 2, 29)
  if (month === 2 && day === 29) return isLeap(issueYear) ? [leapDay] : []
  const sameDay = iso(issueYear, month, day)
  const mayBeLeapDay = isLeap(issueYear) && !isLeap(year) && ((month === 2 && day === 28) || (month === 3 && day === 1))
  return mayBeLeapDay ? [sameDay, leapDay] : [sameDay]
}

/** Was a document issued on `issueDate` under the rule, and may the holder have applied for it in its age band? */
function ruleFits(band, birthDate, issueDate) {
  if ((band.issuedFrom && issueDate < band.issuedFrom) || (band.issuedTo && issueDate > band.issuedTo)) return false
  if (!birthDate) return true
  return ageOn(birthDate, addDays(issueDate, -APPLICATION_LEAD_DAYS)) < band.belowAge && ageOn(birthDate, issueDate) >= band.fromAge
}

/**
 * The date of issue of a document from its expiry date: every day that the issuing state's rules lead from to the
 * expiry date, that is after the birth date and not in the future, and whose age band fits the holder.
 * A state's rules are for its own citizens' identity cards and passports, so they hold only when the holder's
 * nationality is the issuing state. That also guards the codes, which no check digit covers: a residence permit
 * misread as an identity card would need its nationality misread too before a citizen's rule applied.
 * @param {{ issuingState: string, nationality: string, documentCode: string, birthDate: string, expiryDate: string,
 *   today: string }} input MRZ codes; ISO dates, '' when unknown (no birth date: every age band is possible; no
 *   expiry date: 'unknown')
 * @param {RuleTable} [rules]
 * @returns {IssueDate} never 'notRequired' or 'skipped'
 */
export function deduceIssueDate({ issuingState, nationality, documentCode, birthDate, expiryDate, today }, rules = VALIDITY_RULES) {
  const stateRules = Object.hasOwn(rules, issuingState) ? rules[issuingState] : null
  const documentRules = stateRules && Object.hasOwn(stateRules, documentCode) ? stateRules[documentCode] : null
  if (!documentRules || nationality !== issuingState || !expiryDate) return answer('unknown')
  if (documentRules.cappedExpiries.includes(expiryDate)) return answer('unknown')
  const found = documentRules.bands.flatMap((band) =>
    issueDaysBefore(expiryDate, band.years)
      .filter((date) => date <= today && (!birthDate || date > birthDate) && ruleFits(band, birthDate, date))
      .map((date) => ({ date, years: band.years })),
  )
  const candidates = Object.freeze(
    found
      .filter((candidate, index) => found.findIndex((other) => other.date === candidate.date) === index)
      .sort((a, b) => (a.date < b.date ? -1 : 1))
      .map(({ date, years }) => Object.freeze({ date: display(date), years })),
  )
  if (candidates.length === 0) return answer('unknown')
  return answer(candidates.length === 1 ? 'deduced' : 'ambiguous', candidates)
}

/**
 * The date of issue to show for a parsed MRZ: none when the citizenship does not need it for ЕСТИ, none when the
 * check digits failed (the expiry date may be misread), otherwise worked out from the expiry date.
 * @param {import('./pipeline.js').MrzResult} result
 * @param {ReturnType<typeof import('./pipeline.js').toEstiFields>} esti
 * @param {string} today YYYY-MM-DD
 * @param {RuleTable} [rules]
 * @returns {IssueDate}
 */
export function issueDateOf(result, esti, today, rules = VALIDITY_RULES) {
  if (esti.issueDateRequired === false) return NOT_REQUIRED
  if (!result.valid) return SKIPPED
  const { birthDate, expiryDate } = issueDateContext(result, esti, today)
  const code = (field) => String(result.fields[field] || '').replace(/<+$/, '')
  const codes = { issuingState: code('issuingState'), nationality: code('nationality'), documentCode: code('documentCode') }
  return deduceIssueDate({ ...codes, birthDate, expiryDate, today }, rules)
}
