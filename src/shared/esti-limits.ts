// The ЕСТИ field limits, in one place: the check-in form, the CSV content and the MRZ suggestions all check the
// same numbers, so they must not each keep their own copy.

/** Column limit from the ЕСТИ interface description: names (first, middle, last). */
export const MAX_NAME_LENGTH = 150

/** Column limit from the ЕСТИ interface description: document number. */
export const MAX_DOCUMENT_NUMBER_LENGTH = 20

/**
 * ICAO document numbers use only A-Z and 0-9. Holding guests to that also stops one from typing a spreadsheet
 * formula such as =cmd|'/C calc'!A0 that would land in the CSV the owner opens in Excel.
 */
export const DOCUMENT_NUMBER_PATTERN = /^[A-Z0-9]{1,20}$/

// '=', '+', '-' and '@' start a formula in Excel and LibreOffice; tab and carriage return can hide one.
const FORMULA_STARTS: ReadonlySet<string> = new Set([
  '=',
  '+',
  '-',
  '@',
  '\t',
  '\r',
])

/** True if a spreadsheet would read the text as a formula; the CSV writer must neutralise such a cell. */
export function startsLikeFormula(value: string): boolean {
  return value.length > 0 && FORMULA_STARTS.has(value.charAt(0))
}
