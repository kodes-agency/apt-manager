// The scoring of the MRZ read-rate benchmark (bench-mrz.ts): what counts as a correct read, a misread and a wrong
// date of issue, and the floor the rate must stay above. Pure, so it is unit tested without a browser.

/** Compare every strip field used for check-in, including those without a check digit. */
interface StripFields {
  readonly format: string
  readonly firstName: string | null
  readonly birthDate: string | null
  readonly expirationDate: string | null
  readonly nationality: string | null
  readonly issuingState: string | null
  readonly documentCode: string | null
  readonly sex: string | null
  readonly personalNumber: string | null
}

export interface Reading extends StripFields {
  /** Every check digit that covers data passed. */
  readonly valid: boolean
  readonly documentNumber: string | null
  readonly lastName: string | null
  /** How the date of issue came out (the app's `suggestIssueDate`), and the dates it offers. */
  readonly issueStatus: string
  readonly issueDates: readonly string[]
}

/** What the document really says, worked out by hand from the specimen image. */
export interface Expected extends StripFields {
  readonly documentNumber: string
  readonly lastName: string
  /** The date of issue the app should work out, or null where it must offer none (no rule, or not needed). */
  readonly issueDate: string | null
}

export type Verdict = 'read' | 'unread' | 'misread'

export interface Outcome {
  readonly verdict: Verdict
  /** The app offered a date of issue that is not the real one: the guest could confirm it by mistake. */
  readonly wrongDate: boolean
}

/** The measured rate of 2026-12-09, over 24 reads (4 specimens, the clean image and 5 degraded photos each). */
export const MEASURED_READ_RATE = 1
/**
 * The rate below which the benchmark fails: the measured rate minus a margin of two reads in 24. The reader works to
 * a time budget (scan-loop.ts), so a slow or busy machine can lose a read or two; a fall past that is a regression.
 */
export const READ_RATE_MARGIN = 2 / 24
export const MIN_READ_RATE = MEASURED_READ_RATE - READ_RATE_MARGIN

/** A read is only right when the check digits pass and every scored field matches. */
export function judge(reading: Reading | null, expected: Expected): Outcome {
  if (reading === null || !reading.valid) {
    return { verdict: 'unread', wrongDate: false }
  }
  const right =
    reading.documentNumber === expected.documentNumber &&
    reading.lastName === expected.lastName &&
    reading.firstName === expected.firstName &&
    reading.format === expected.format &&
    reading.birthDate === expected.birthDate &&
    reading.expirationDate === expected.expirationDate &&
    reading.nationality === expected.nationality &&
    reading.issuingState === expected.issuingState &&
    reading.documentCode === expected.documentCode &&
    reading.sex === expected.sex &&
    reading.personalNumber === expected.personalNumber
  const offered = reading.issueDates.length > 0
  const wrongDate =
    offered &&
    (expected.issueDate === null ||
      !reading.issueDates.includes(expected.issueDate) ||
      (reading.issueStatus === 'deduced' &&
        reading.issueDates[0] !== expected.issueDate))
  return { verdict: right ? 'read' : 'misread', wrongDate }
}

export interface Summary {
  readonly total: number
  readonly read: number
  readonly misread: number
  readonly wrongDates: number
  readonly rate: number
}

export function summarise(outcomes: readonly Outcome[]): Summary {
  const total = outcomes.length
  const count = (verdict: Verdict) =>
    outcomes.filter((outcome) => outcome.verdict === verdict).length
  const read = count('read')
  return {
    total,
    read,
    misread: count('misread'),
    wrongDates: outcomes.filter((outcome) => outcome.wrongDate).length,
    rate: total === 0 ? 0 : read / total,
  }
}

/** Why the run fails, one line each; empty when it passes. A misread or a wrong date fails at any rate. */
export function failures(
  summary: Summary,
  minRate: number = MIN_READ_RATE,
): readonly string[] {
  const problems: string[] = []
  if (summary.total === 0) problems.push('no photos were read')
  // Rates are compared in reads, so 22 of 24 passes a floor of 22/24 despite floating-point noise.
  if (summary.read < Math.ceil(minRate * summary.total - 1e-9)) {
    problems.push(
      `read rate ${(summary.rate * 100).toFixed(1)}% is below the floor of ${(minRate * 100).toFixed(1)}%`,
    )
  }
  if (summary.misread > 0) {
    problems.push(
      `${summary.misread} read(s) passed the check digits but gave incorrect fields`,
    )
  }
  if (summary.wrongDates > 0) {
    problems.push(`${summary.wrongDates} read(s) offered a wrong date of issue`)
  }
  return problems
}
