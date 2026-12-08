// Whether a CSV cell could be run as a spreadsheet formula when the owner opens the ЕСТИ file (security H1, D10).
// Stricter than startsLikeFormula in #/shared/esti-limits: it also looks past leading blanks and invisible
// characters, and treats the full-width signs as formula signs. No real ЕСТИ value starts that way (names, ids,
// dates and prices never do), so refusing them costs nothing, while a spreadsheet that trims or normalises a cell
// on import would otherwise run it. Used by the content builder (one guest blocked) and the CSV channel (the file).
import { startsLikeFormula } from '#/shared/esti-limits'

// Whitespace (\s covers space, tab, CR, LF, NBSP, U+FEFF and the Unicode spaces) and the zero-width characters.
const INVISIBLE_LEAD = /^[\s\u180E\u200B-\u200D\u2060]+/u

// '=', '+', '-', '@' and their full-width forms (U+FF1D, U+FF0B, U+FF0D, U+FF20).
const FORMULA_SIGNS: ReadonlySet<string> = new Set([
  '=',
  '+',
  '-',
  '@',
  '\uFF1D',
  '\uFF0B',
  '\uFF0D',
  '\uFF20',
])

/** True for a cell to refuse: a formula sign first, or after blanks/invisible characters, or a leading tab/CR. */
export function looksLikeFormula(value: string): boolean {
  if (startsLikeFormula(value)) return true
  const visible = value.replace(INVISIBLE_LEAD, '')
  return visible.length > 0 && FORMULA_SIGNS.has(visible.charAt(0))
}
