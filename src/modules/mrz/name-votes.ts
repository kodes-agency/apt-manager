// Rules for capturing the code-line side (no DOM). No check digit covers the name line, so a frame whose check digits
// pass can still carry a misread name (H read as W, a stray letter before it): the live scan keeps reading frames of
// the same document until two agree on the name, within a small budget.
import type { ParsedMrzFields } from './types'

/**
 * `agreeing`: frames that must read the same name. `maxReadings`, `maxMs` (counted from the first reading): when to
 * stop waiting for agreement and take the name read most often.
 */
export interface NameVoteLimits {
  readonly agreeing: number
  readonly maxReadings: number
  readonly maxMs: number
}

export const NAME_VOTES: NameVoteLimits = Object.freeze({
  agreeing: 2,
  maxReadings: 4,
  maxMs: 4000,
})

/** The parts of a check-digit-valid MRZ reading that the votes compare. */
export interface NameReading {
  readonly format: string
  readonly documentNumber: string | null
  readonly fields: ParsedMrzFields
}

export interface NameDecision<TReading extends NameReading> {
  readonly reading: TReading
  readonly agreed: boolean
  readonly frames: number
}

const nameOf = (reading: NameReading): string =>
  `${reading.fields['lastName'] ?? ''}<<${reading.fields['firstName'] ?? ''}`

const SAME_DOCUMENT_FIELDS: ReadonlyArray<keyof ParsedMrzFields> =
  Object.freeze([
    'birthDate',
    'expirationDate',
    'documentCode',
    'issuingState',
    'nationality',
  ])

/**
 * Two readings of one document: every field a check digit covers is the same, and so are the codes the date of issue
 * is worked out by (issue-date.ts), which no check digit covers.
 */
export function sameDocument(a: NameReading, b: NameReading): boolean {
  return (
    a.format === b.format &&
    a.documentNumber === b.documentNumber &&
    SAME_DOCUMENT_FIELDS.every((field) => a.fields[field] === b.fields[field])
  )
}

/** The readings after another one whose check digits passed: a reading of another document starts them again. */
export function addReading<TReading extends NameReading>(
  readings: readonly TReading[],
  reading: TReading,
): readonly TReading[] {
  const first = readings.at(0)
  const kept =
    first !== undefined && sameDocument(first, reading) ? readings : []
  return Object.freeze([...kept, reading])
}

function countNames(
  readings: readonly NameReading[],
): ReadonlyMap<string, number> {
  return readings.reduce(
    (counts, reading) =>
      new Map(counts).set(
        nameOf(reading),
        (counts.get(nameOf(reading)) ?? 0) + 1,
      ),
    new Map<string, number>(),
  )
}

/**
 * The reading to capture, or null to read another frame. Agreed: the latest reading, once its name has been read in
 * `agreeing` frames. Otherwise, when `maxReadings` or `maxMs` is spent: the latest reading of the most-read name.
 * @param readings of one document ({@link sameDocument}), oldest first
 * @param elapsedMs since the first of them
 */
export function nameDecision<TReading extends NameReading>(
  readings: readonly TReading[],
  elapsedMs: number,
  limits: NameVoteLimits = NAME_VOTES,
): NameDecision<TReading> | null {
  const latest = readings.at(-1)
  if (latest === undefined) return null
  const counts = countNames(readings)
  if ((counts.get(nameOf(latest)) ?? 0) >= limits.agreeing)
    return { reading: latest, agreed: true, frames: readings.length }
  if (readings.length < limits.maxReadings && elapsedMs < limits.maxMs)
    return null
  const most = Math.max(...counts.values())
  const chosen =
    [...readings]
      .reverse()
      .find((reading) => counts.get(nameOf(reading)) === most) ?? latest
  return { reading: chosen, agreed: false, frames: readings.length }
}
