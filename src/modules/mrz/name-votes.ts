// No check digit protects the name. Compare intact readings from different
// preprocessing passes, even when each one has valid check digits.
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
  readonly nameLineRepaired?: boolean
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
    'personalNumber',
    'optional2',
    'sex',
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
 * `agreeing` frames. Otherwise, when `maxReadings` or `maxMs` is spent: prefer intact readings and take the most frequent name.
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
  // A repeated crop can lose the same letters twice. Require an intact
  // reading to corroborate a repaired name before reporting agreement.
  const intact = readings.filter((reading) => !reading.nameLineRepaired)
  const counts = countNames(readings)
  const confirmed = intact.some((reading) => nameOf(reading) === nameOf(latest))
  if (confirmed && (counts.get(nameOf(latest)) ?? 0) >= limits.agreeing)
    return { reading: latest, agreed: true, frames: readings.length }
  if (readings.length < limits.maxReadings && elapsedMs < limits.maxMs)
    return null
  const pool = intact.length ? intact : readings
  const most = Math.max(
    ...pool.map((reading) => counts.get(nameOf(reading)) ?? 0),
  )
  const chosen =
    [...pool]
      .reverse()
      .find((reading) => counts.get(nameOf(reading)) === most) ?? latest
  return { reading: chosen, agreed: false, frames: readings.length }
}

/** Automatic fill needs independent intact votes. A conflict requires a
 * two-vote lead, and a timeout is never treated as confirmation. */
export function verifiedName(
  readings: readonly NameReading[],
  soft: boolean,
): boolean {
  const latest = readings.at(-1)
  if (!latest || latest.nameLineRepaired || !latest.fields.lastName)
    return false
  const intact = readings.filter((r) => !r.nameLineRepaired)
  const decision = nameDecision(
    intact,
    0,
    soft ? { ...NAME_VOTES, agreeing: 3 } : NAME_VOTES,
  )
  if (!decision?.agreed) return false
  const matching = intact.filter((r) => nameOf(r) === nameOf(latest)).length
  return matching - (intact.length - matching) >= 2
}

/** One photo, multiple preprocessing passes. Passport subtype is printed
 * beside the unchecked name. A disputed subtype and name have to win
 * together. Never vote away a discrepancy in the other document fields. */
export function photoConsensus(readings: readonly NameReading[]): boolean {
  const latest = readings.at(-1)
  if (!latest || readings.length < 2) return false
  let matching = 0
  for (const candidate of readings) {
    if (candidate.nameLineRepaired) return false
    const exact = sameDocument(candidate, latest)
    if (!exact) {
      const code = latest.fields.documentCode
      if (
        latest.format !== 'TD3' ||
        !code?.startsWith('P') ||
        !candidate.fields.documentCode?.startsWith('P') ||
        !sameDocument(
          { ...candidate, fields: { ...candidate.fields, documentCode: code } },
          latest,
        )
      )
        return false
    }
    if (exact && nameOf(candidate) === nameOf(latest)) matching += 1
  }
  return matching * 2 - readings.length >= 2 && verifiedName(readings, false)
}
