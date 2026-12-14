// Pure OCR text -> validated MRZ parse (no I/O, no DOM). The `mrz` package is injected as `parse`: it may load
// only through a dynamic import() when the guest taps Scan, so this file must not import it, not even its types.
// The raw code lines never leave this file: the result holds only the parsed fields and flags (decision 77).
import { egnBirthDate, hasValidEgnChecksum } from '#/shared/egn'
import type { ParsedMrz, ParsedMrzFields } from './types'

/** The part of the `mrz` package's parse() result that is read here (mrz 5.0.2). */
export interface MrzParseResult {
  readonly format: string
  readonly valid: boolean
  readonly fields: ParsedMrzFields &
    Readonly<Record<string, string | null | undefined>>
  readonly documentNumber?: string | null
  readonly details: ReadonlyArray<{
    readonly field: string | null
    readonly autocorrect?: readonly unknown[]
    readonly valid: boolean
  }>
}

/** The `mrz` package's parse(); it throws on text that fits none of its formats. */
export type MrzParse = (
  lines: readonly string[],
  options: { autocorrect: boolean },
) => MrzParseResult

/** A window of OCR lines brought to the length of a known MRZ layout. */
export interface MrzCandidate {
  readonly format: string
  readonly lines: readonly string[]
  readonly originalLines: readonly string[]
  /** Index of the line holding the name: no check digit covers it. */
  readonly nameLine: number
}

type CutSide = 'left' | 'right'

const MRZ_CHARS = /[^A-Z0-9<]/g
const LOOKALIKES_OF_FILLER = /[«‹([{]/g
const LENGTH_TOLERANCE = 2

/** Supported layouts. `nameLine` is the index of the line holding the name. */
const LAYOUTS = Object.freeze([
  { format: 'TD1', lineCount: 3, lineLength: 30, nameLine: 2 },
  { format: 'TD3', lineCount: 2, lineLength: 44, nameLine: 0 },
  { format: 'TD2', lineCount: 2, lineLength: 36, nameLine: 0 },
])

/**
 * mrz 5.0.2 marks a sex other than M, F or "<" (such as X, "unspecified" in ICAO 9303, or a misread letter)
 * as an invalid field with `fields.sex === null`. No check digit covers sex, so it never makes the rest of the
 * reading untrustworthy: it is treated as unspecified and the guest is asked.
 */
const UNCHECKED_FIELDS: readonly (string | null)[] = Object.freeze(['sex'])
const UNNAMED_FIELD = 'unnamed'

/** Uppercase, drop spaces, map filler look-alikes to "<", keep only MRZ characters, drop empty lines. */
export function cleanOcrText(text: string): string[] {
  return String(text)
    .split(/\r?\n/)
    .map((line) =>
      line
        .toUpperCase()
        .replace(/\s+/g, '')
        .replace(LOOKALIKES_OF_FILLER, '<')
        .replace(MRZ_CHARS, ''),
    )
    .filter((line) => line.length > 0)
}

/** Ways to bring a line to the exact length: pad on the right, or drop extra characters on the right or the left. */
function lengthVariants(line: string, length: number): string[] {
  if (line.length === length) return [line]
  if (line.length < length) return [line + '<'.repeat(length - line.length)]
  return [...new Set([line.slice(0, length), line.slice(line.length - length)])]
}

/** Every way to pick one option from each list, in order. */
function combinations(lists: readonly (readonly string[])[]): string[][] {
  return lists.reduce<string[][]>(
    (acc, options) =>
      acc.flatMap((prefix) => options.map((option) => [...prefix, option])),
    [[]],
  )
}

/** Every window of consecutive lines that fits a known MRZ layout, in every length repair. */
export function findMrzCandidates(lines: readonly string[]): MrzCandidate[] {
  return LAYOUTS.flatMap(({ format, lineCount, lineLength, nameLine }) =>
    lines
      .map((_, start) => lines.slice(start, start + lineCount))
      .filter((window) => window.length === lineCount)
      .filter((window) =>
        window.every(
          (line) => Math.abs(line.length - lineLength) <= LENGTH_TOLERANCE,
        ),
      )
      .flatMap((window) =>
        combinations(
          window.map((line) => lengthVariants(line, lineLength)),
        ).map((repaired) => ({
          format,
          lines: repaired,
          originalLines: window,
          nameLine,
        })),
      ),
  )
}

/** The side a line was cut on to fit its layout, or null when it was not cut or either cut fits. */
function cutSide(original: string, repaired: string): CutSide | null {
  if (original.length <= repaired.length) return null
  const cutLeft = original.endsWith(repaired)
  if (cutLeft === original.startsWith(repaired)) return null
  return cutLeft ? 'left' : 'right'
}

/**
 * The stray text cut from the other code lines (their check digits chose the cut), when every one of them lost the
 * same text on the same side: a mark before or after all the lines, such as the card edge or a finger. Null when no
 * other line was cut, or they were cut differently.
 */
function strayOfOtherLines(
  candidate: MrzCandidate,
): { side: CutSide; text: string } | null {
  const cuts = candidate.lines.flatMap((line, index) => {
    if (index === candidate.nameLine) return []
    const original = candidate.originalLines[index] ?? ''
    const side = cutSide(original, line)
    if (!side) return []
    const text =
      side === 'left'
        ? original.slice(0, original.length - line.length)
        : original.slice(line.length)
    return [{ side, text }]
  })
  const first = cuts.at(0)
  return first !== undefined &&
    cuts.every((cut) => cut.side === first.side && cut.text === first.text)
    ? first
    : null
}

/**
 * Does the name line still carry the stray text the check digits cut from the other lines, but was cut on the
 * other side? The code lines share their margins, so a mark beside them reaches every line; an extra filler is
 * cut anyway.
 */
function nameCutUnlikeOthers(candidate: MrzCandidate): boolean {
  const original = candidate.originalLines[candidate.nameLine] ?? ''
  const repaired = candidate.lines[candidate.nameLine] ?? ''
  const stray = strayOfOtherLines(candidate)
  if (!stray) return false
  const carriesStray =
    stray.side === 'left'
      ? original.startsWith(stray.text)
      : original.endsWith(stray.text)
  const nameSide = cutSide(original, repaired)
  return carriesStray && nameSide !== null && nameSide !== stray.side
}

/** A parse, with what the ranking needs that the result does not carry. */
interface Ranked {
  readonly parsed: ParsedMrz
  readonly nameCutUnlikeOthers: boolean
}

/** The parse of one candidate, or null when `mrz` rejects it or it is a false French ID card. */
function tryParse(candidate: MrzCandidate, parse: MrzParse): Ranked | null {
  let result: MrzParseResult
  try {
    result = parse(candidate.lines, { autocorrect: true })
  } catch {
    // Expected: most windows of OCR text fit no MRZ format, and `mrz` throws for those. Not an error to report.
    return null
  }
  // mrz routes any 2 × 36 block with digits at positions 30-35 to the French ID parser; real ones start IDFRA
  const firstLine = candidate.lines[0] ?? ''
  if (result.format === 'FRENCH_NATIONAL_ID' && !firstLine.startsWith('IDFRA'))
    return null
  const failed = result.details
    .filter((detail) => !detail.valid)
    .map((detail) => detail.field)
  // Only the Swiss driving licence has details without a field name; one that fails still counts as a failure
  const invalidFields = failed.flatMap((field) =>
    UNCHECKED_FIELDS.includes(field) ? [] : [field ?? UNNAMED_FIELD],
  )
  const originalNameLine = candidate.originalLines[candidate.nameLine] ?? ''
  const repairedNameLine = candidate.lines[candidate.nameLine] ?? ''
  const parsed: ParsedMrz = Object.freeze({
    format: result.format,
    valid: result.valid || (failed.length > 0 && invalidFields.length === 0),
    fields: Object.freeze({ ...result.fields }),
    documentNumber:
      result.documentNumber ?? result.fields.documentNumber ?? null,
    invalidFields: Object.freeze(invalidFields),
    nameLineRepaired:
      originalNameLine !== repairedNameLine ||
      result.details.some(
        (detail) =>
          (detail.field === 'firstName' || detail.field === 'lastName') &&
          Boolean(detail.autocorrect?.length),
      ),
    nameMayBeTruncated:
      originalNameLine.length >= repairedNameLine.length &&
      /[A-Z]$/.test(repairedNameLine),
    personalNumberCheckOk: result.details.some(
      (detail) => detail.field === 'personalNumberCheckDigit' && detail.valid,
    ),
  })
  return { parsed, nameCutUnlikeOthers: nameCutUnlikeOthers(candidate) }
}

// These slots are alphanumeric internationally, so the general parser leaves
// look-alike letters alone. Only Bulgarian ЕГН slots are known to be numeric.
const DIGITS: Readonly<Record<string, string>> = {
  O: '0',
  I: '1',
  Z: '2',
  S: '5',
  G: '6',
  B: '8',
}

function retryEgn(
  candidate: MrzCandidate,
  original: ParsedMrz,
  parse: MrzParse,
): Ranked | null {
  const { fields, format } = original
  if (fields.issuingState !== 'BGR' || fields.nationality !== 'BGR') return null
  if (format !== 'TD1' && format !== 'TD3') return null
  const raw = format === 'TD1' ? fields.optional2 : fields.personalNumber
  if (!raw || raw.length !== 10 || !/[OIZSGB]/.test(raw)) return null
  const digits = raw.replace(/[OIZSGB]/g, (letter) => DIGITS[letter] ?? letter)
  if (!hasValidEgnChecksum(digits)) return null
  const birth = egnBirthDate(digits)
  if (!birth || birth.slice(2).replaceAll('-', '') !== fields.birthDate)
    return null

  // Reparse the complete strip, preserving every printed check digit.
  const start = format === 'TD1' ? 18 : 28
  const line = candidate.lines[1] ?? ''
  if (line.slice(start, start + 10) !== raw) return null
  const fixed = line.slice(0, start) + digits + line.slice(start + 10)
  const lines = candidate.lines.map((value, index) =>
    index === 1 ? fixed : value,
  )
  const retry = tryParse({ ...candidate, lines }, parse)
  return retry?.parsed.valid ? retry : null
}

/**
 * Fewer invalid fields first; among equals, a name line cut on the same side as the lines the check digits repaired
 * (no check digit can choose its side), then an unrepaired name line.
 */
function rank(a: Ranked, b: Ranked): number {
  return (
    a.parsed.invalidFields.length - b.parsed.invalidFields.length ||
    Number(a.nameCutUnlikeOthers) - Number(b.nameCutUnlikeOthers) ||
    Number(a.parsed.nameLineRepaired) - Number(b.parsed.nameLineRepaired)
  )
}

/**
 * Best parse of the MRZ in OCR text: a fully valid one (preferring an unrepaired name line), else the one
 * with the fewest invalid fields. Returns null when nothing looks like an MRZ.
 */
export function parseMrzText(text: string, parse: MrzParse): ParsedMrz | null {
  const ranked = findMrzCandidates(cleanOcrText(text)).flatMap((candidate) => {
    const one = tryParse(candidate, parse)
    if (!one) return []
    return [retryEgn(candidate, one.parsed, parse) ?? one]
  })
  const best = [...ranked].sort(rank).at(0)
  return best ? best.parsed : null
}
