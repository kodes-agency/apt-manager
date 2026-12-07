// Pure date-of-issue helpers: OCR text -> calendar-date candidates -> the issue date, checked against the MRZ expiry.
// Only dates come out of here: the OCR text itself (which can hold a home address) is never kept or returned.

/**
 * A date read from the document. `year` is as printed: four digits, or two (0-99) when `yearDigits` is 2.
 * @typedef {{ day: number, month: number, year: number, yearDigits: 2 | 4 }} DateCandidate
 * @typedef {{ date: string, status: 'verified' | 'unverified' | 'none', warnings: string[] }} IssueDate
 * The dates found by each independent OCR pass over the document, one list per pass.
 * @typedef {ReadonlyArray<ReadonlyArray<DateCandidate>>} PassReads
 */

// OCR look-alikes of digits inside a digit group.
const DIGIT_LOOKALIKES = Object.freeze({ O: '0', I: '1', l: '1', '|': '1', S: '5', B: '8', Z: '2' })
const DIGITISH = '[0-9OIl|SBZ]'
const PUNCTUATION_SEPARATOR = '\\s*[./\\-,]\\s*'
const SEPARATOR = `(${PUNCTUATION_SEPARATOR}|\\s+)`
const YEAR = `(${DIGITISH}{4}|${DIGITISH}{2})(?![0-9])`
// DD.MM.YYYY, DD/MM/YY, DD-MM-YYYY, DD MM YYYY ... (sticky: matched only at the position being scanned)
const NUMERIC_DATE = new RegExp(`(${DIGITISH}{2})${SEPARATOR}(${DIGITISH}{2})${SEPARATOR}${YEAR}`, 'y')
// DD MMM YYYY, DD MMM YY, and bilingual DD MMM/MMM YY
const MONTH_WORD = '([\\p{L}0]{3,10})\\.?'
const NAMED_DATE = new RegExp(
  `(${DIGITISH}{1,2})(?:${PUNCTUATION_SEPARATOR}|\\s+)?${MONTH_WORD}(?:\\s*[/|\\\\]\\s*${MONTH_WORD})?(?:${PUNCTUATION_SEPARATOR}|\\s+)?${YEAR}`,
  'uy',
)
const REAL_DIGIT = /[0-9]/
// A digit and a date separator just before a position: it is inside a year-first date such as 2018-05-11.
const JOINED_TO_DIGITS = /[0-9][./-]$/
// What may not follow a two-digit year after a month name: a letter, or a lower-case word such as a unit ("18 cm").
// Document values are printed in capitals, so an upper-case word after it (an issuing authority) is allowed.
const WORD_AFTER_SHORT_YEAR = /^(?:\p{L}|\s+\p{Ll})/u
const YEAR_RANGE = Object.freeze({ min: 1900, max: 2099 })

// Month names and abbreviations, upper case without diacritics: EN, FR, DE, ES, IT, BG.
const MONTH_WORDS = Object.freeze([
  ['JAN JANV JANUARY JANVIER JANUAR ENE ENERO GEN GENNAIO ЯНУ ЯНУАРИ', 1],
  ['FEB FEV FEVR FEBRUARY FEVRIER FEBRUAR FEBRERO FEBBRAIO ФЕВ ФЕВРУАРИ', 2],
  ['MAR MARS MRZ MARCH MARZ MARZO МАР МАРТ', 3],
  ['APR AVR ABR APRIL AVRIL ABRIL APRILE АПР АПРИЛ', 4],
  ['MAY MAI MAG MAYO MAGGIO МАИ', 5],
  ['JUN JUIN GIU JUNE JUNI JUNIO GIUGNO ЮНИ', 6],
  ['JUL JUIL LUG JULY JUILLET JULI JULIO LUGLIO ЮЛИ', 7],
  ['AUG AOU AOUT AGO AUGUST AGOSTO АВГ АВГУСТ', 8],
  ['SEP SEPT SET SEPTEMBER SEPTEMBRE SEPTIEMBRE SETIEMBRE SETTEMBRE СЕП СЕПТЕМВРИ', 9],
  ['OCT OKT OTT OCTOBER OCTOBRE OKTOBER OCTUBRE OTTOBRE ОКТ ОКТОМВРИ', 10],
  ['NOV NOVEMBER NOVEMBRE NOVIEMBRE НОЕ НОЕМВРИ', 11],
  ['DEC DEZ DIC DECEMBER DECEMBRE DEZEMBER DICIEMBRE DICEMBRE ДЕК ДЕКЕМВРИ', 12],
])
const MONTHS = new Map(MONTH_WORDS.flatMap(([words, month]) => words.split(' ').map((word) => [word, month])))

const MIN_VALIDITY_YEARS = 1
const MAX_VALIDITY_YEARS = 15
// A fitting date is 'verified' only when passes over at least this many different crops read it: one misread digit of
// a year can make a printed expiry date or a wrong year fit the validity rule, and a single read cannot tell.
const MIN_AGREEING_PASSES = 2
const WARNINGS = Object.freeze({
  once: 'The issue date was read only once: check the issue date.',
  several: 'Several dates fit the expiry date: check the issue date.',
  likeExpiry: 'This date could be the printed expiry date misread: check the issue date.',
  missing: 'No date of issue that matches the expiry date was found: type the issue date.',
})

const isLeap = (year) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
const daysIn = (month, year) => [31, isLeap(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]

/** Digit group with look-alikes repaired, or NaN unless it holds at least one real digit. */
function digitsOf(group) {
  if (!REAL_DIGIT.test(group)) return Number.NaN
  return Number([...group].map((char) => DIGIT_LOOKALIKES[char] ?? char).join(''))
}

/** Month number of a month name in any supported language (case, accents and a 0 read for O do not matter). */
function monthOf(word) {
  if (!word) return null
  const key = word.toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/0/g, 'O')
  return MONTHS.get(key) ?? null
}

/** The month of a single or bilingual month name; null when unknown or when the two names disagree. */
function monthOfNames(first, second) {
  const a = monthOf(first)
  const b = monthOf(second)
  if (a && b) return a === b ? a : null
  return a || b
}

/** @returns {DateCandidate | null} a real calendar date, or null */
function calendarDate(day, month, yearGroup) {
  const year = digitsOf(yearGroup)
  const yearDigits = yearGroup.length === 4 ? 4 : 2
  if (![day, month, year].every(Number.isInteger)) return null
  if (yearDigits === 4 && (year < YEAR_RANGE.min || year > YEAR_RANGE.max)) return null
  // A two-digit year's leap status is the same in 19xx and 20xx except for 00; be lenient there.
  const fullYear = yearDigits === 4 ? year : 2000 + year
  if (month < 1 || month > 12 || day < 1 || day > daysIn(month, fullYear)) return null
  return Object.freeze({ day, month, year, yearDigits })
}

/** A numeric date at `index`: two-digit years need a punctuation separator, so "01 11 10" is not a date. */
function numericDateAt(line, index) {
  NUMERIC_DATE.lastIndex = index
  const match = NUMERIC_DATE.exec(line)
  if (!match) return null
  const [, dayGroup, separatorA, monthGroup, separatorB, yearGroup] = match
  const punctuated = /[./\-,]/.test(separatorA + separatorB)
  if (yearGroup.length === 2 && !punctuated) return null
  const found = calendarDate(digitsOf(dayGroup), digitsOf(monthGroup), yearGroup)
  return found && { found, end: NUMERIC_DATE.lastIndex }
}

/** A date with a month name at `index`; a two-digit year must not run into a word ("11 MAY 18 cm" is no date). */
function namedDateAt(line, index) {
  NAMED_DATE.lastIndex = index
  const match = NAMED_DATE.exec(line)
  if (!match) return null
  const [, dayGroup, firstName, secondName, yearGroup] = match
  const end = NAMED_DATE.lastIndex
  if (yearGroup.length === 2 && WORD_AFTER_SHORT_YEAR.test(line.slice(end))) return null
  const month = monthOfNames(firstName, secondName)
  const found = month && calendarDate(digitsOf(dayGroup), month, yearGroup)
  return found && { found, end }
}

/** May a date start at `index`: not right after a real digit, nor after a digit and a separator (2018-05-11). */
function canStartAt(line, index) {
  const before = line.slice(Math.max(0, index - 2), index)
  return !REAL_DIGIT.test(before.slice(-1)) && !JOINED_TO_DIGITS.test(before)
}

/** All dates in one line, left to right. */
function datesInLine(line) {
  const found = []
  let index = 0
  while (index < line.length) {
    const hit = canStartAt(line, index) ? numericDateAt(line, index) || namedDateAt(line, index) : null
    if (hit) found.push(hit.found)
    index = hit ? hit.end : index + 1
  }
  return found
}

/**
 * Calendar dates in OCR text: DD.MM.YYYY, DD.MM.YY, DD/MM/YYYY, DD-MM-YYYY, DD MM YYYY, "DD MMM YYYY", "DD MMM YY"
 * and bilingual "14 JAN/JAN 20", with month names in English, French, German, Spanish, Italian and Bulgarian, and
 * common OCR look-alikes repaired inside digit groups (O→0, I/l/|→1, S→5, B→8, Z→2). Returns only valid dates.
 * @param {string} text
 * @returns {ReadonlyArray<DateCandidate>}
 */
export function findDateCandidates(text) {
  if (typeof text !== 'string') return Object.freeze([])
  return Object.freeze(text.split(/\r?\n/).flatMap((line) => datesInLine(line.normalize('NFC'))))
}

const pad = (value) => String(value).padStart(2, '0')
const iso = (year, month, day) => `${year}-${pad(month)}-${pad(day)}`
const display = (isoDate) => isoDate.split('-').reverse().join('.')

/** ISO date `days` days after `isoDate` (UTC calendar arithmetic). */
function addDays(isoDate, days) {
  const [year, month, day] = isoDate.split('-').map(Number)
  const shifted = new Date(Date.UTC(year, month - 1, day + days))
  return iso(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, shifted.getUTCDate())
}

/** The day(s) `years` years after `isoDate`: 29 February lands on 28 February or 1 March in a common year. */
function anniversaries(isoDate, years) {
  const [year, month, day] = isoDate.split('-').map(Number)
  const target = year + years
  if (month === 2 && day === 29 && !isLeap(target)) return [iso(target, 2, 28), iso(target, 3, 1)]
  return [iso(target, month, day)]
}

/** Is the expiry exactly N whole years after the issue date, or N years minus one day (1 ≤ N ≤ 15)? */
function fitsValidity(issue, expiry) {
  if (!expiry) return false
  const dayAfterExpiry = addDays(expiry, 1)
  const span = Number(expiry.slice(0, 4)) - Number(issue.slice(0, 4))
  return [span, span + 1]
    .filter((years) => years >= MIN_VALIDITY_YEARS && years <= MAX_VALIDITY_YEARS)
    .some((years) => anniversaries(issue, years).some((day) => day === expiry || day === dayAfterExpiry))
}

/** ISO dates a candidate may stand for: one for a four-digit year, both centuries for a two-digit one. */
function readingsOf(candidate) {
  const { day, month, year, yearDigits } = candidate
  const years = yearDigits === 4 ? [year] : [1900 + year, 2000 + year]
  return years.filter((full) => day <= daysIn(month, full)).map((full) => iso(full, month, day))
}

/**
 * The reading of a candidate that can be the issue date: after the birth date, not in the future, before the expiry
 * date and fitting it (the later century when both do). Null when it repeats the birth or expiry date or none fits.
 */
function fittingReading(candidate, { birthDate, expiryDate, today }) {
  const readings = readingsOf(candidate)
  if (readings.some((reading) => reading === birthDate || reading === expiryDate)) return null
  const plausible = (reading) => (!birthDate || reading > birthDate) && reading <= today && reading < expiryDate
  const fitting = readings.filter((reading) => plausible(reading) && fitsValidity(reading, expiryDate))
  return fitting.length > 0 ? fitting[fitting.length - 1] : null
}

/**
 * For each fitting date, the crops whose passes read it (a crop counts once however often and by however many passes
 * it was read) and the index of the first pass that did.
 * @param {ReadonlyArray<{ candidates: ReadonlyArray<DateCandidate>, crop: unknown }>} passes
 * @returns {Map<string, { crops: Set<unknown>, first: number }>}
 */
function sightingsOf(passes, context) {
  return passes.reduce((seen, { candidates, crop }, index) => {
    const dates = new Set(candidates.map((candidate) => fittingReading(candidate, context)).filter(Boolean))
    const updates = [...dates].map((date) => {
      const before = seen.get(date)
      return [date, before ? { crops: new Set([...before.crops, crop]), first: before.first } : { crops: new Set([crop]), first: index }]
    })
    return new Map([...seen, ...updates])
  }, new Map())
}

/** The date more crops read; on a tie the one an earlier pass read (passes run smallest scale first). */
function mostSighted(sightings) {
  return [...sightings.entries()].sort((a, b) => b[1].crops.size - a[1].crops.size || a[1].first - b[1].first)[0][0]
}

const answer = (date, status, warnings) => Object.freeze({ date, status, warnings: Object.freeze(warnings) })

/** Can the candidate stand for this ISO date (either century of a two-digit year)? */
const standsFor = (candidate, isoDate) => readingsOf(candidate).includes(isoDate)

/**
 * Could the fitting date be the printed expiry date with a misread year? A misread year keeps the expiry's day and
 * month, and the same glare or finger over a digit can fool passes at every scale. The date is told apart from the
 * expiry print only when one pass read it beside a second date with that day and month (the expiry print, even
 * misread; never the birth date): then they are two prints. One pass, not one crop: two page modes over one crop may
 * read one print two ways. Only asked where the expiry is printed in the area read.
 * @param {string} date ISO date that fits
 * @param {PassReads} passes
 */
function mayBeMisreadExpiry(date, passes, context) {
  if (date.slice(5) !== context.expiryDate.slice(5)) return false
  const [, month, day] = date.split('-').map(Number)
  const isDate = (candidate) => fittingReading(candidate, context) === date
  const otherPrint = (candidate) =>
    candidate.day === day &&
    candidate.month === month &&
    !standsFor(candidate, date) &&
    !(context.birthDate && standsFor(candidate, context.birthDate))
  return !passes.some((candidates) => candidates.some(isDate) && candidates.some(otherPrint))
}

/**
 * The date of issue among the dates read by the OCR passes. A date counts only when it fits the MRZ expiry (N whole
 * years, or N years minus a day, 1 ≤ N ≤ 15) and is neither the birth nor the expiry date. It is 'verified' only when
 * exactly one distinct date fits, passes over at least MIN_AGREEING_PASSES different crops read it (passes over the
 * same crop see the same pixels) and, where the expiry date is printed in the area read, it cannot be that print with
 * a misread year (see mayBeMisreadExpiry). One fitting date read from a single crop, one that may be the misread
 * expiry, or several fitting dates are 'unverified' (offering the date more crops read, else the earlier pass's).
 * When no date fits the answer is 'none' with no date, so a date that does not match the expiry is never prefilled.
 * @param {PassReads} reads the dates found by each OCR pass
 * @param {{ birthDate?: string, expiryDate?: string, today: string, expiryPrinted?: boolean }} context ISO
 *   YYYY-MM-DD dates, the expiry from a check-digit-verified MRZ (without it nothing can fit); `expiryPrinted` when
 *   the expiry date is printed in the area read (a passport data page)
 * @param {ReadonlyArray<unknown>} [crops] the crop each pass read, in the order of `reads` (default: every pass its
 *   own crop)
 * @returns {Readonly<IssueDate>}
 */
export function pickIssueDate(reads, { birthDate = '', expiryDate = '', today, expiryPrinted = false }, crops) {
  const cropAt = (index) => (Array.isArray(crops) ? crops[index] : index)
  const passes = (Array.isArray(reads) ? reads : []).flatMap((candidates, index) =>
    Array.isArray(candidates) ? [{ candidates, crop: cropAt(index) }] : [],
  )
  const context = { birthDate, expiryDate, today }
  const sightings = sightingsOf(passes, context)
  if (sightings.size === 0) return answer('', 'none', [WARNINGS.missing])
  if (sightings.size > 1) return answer(display(mostSighted(sightings)), 'unverified', [WARNINGS.several])
  const [[date, { crops: seenIn }]] = sightings
  if (seenIn.size < MIN_AGREEING_PASSES) return answer(display(date), 'unverified', [WARNINGS.once])
  const lists = passes.map(({ candidates }) => candidates)
  if (expiryPrinted && mayBeMisreadExpiry(date, lists, context)) return answer(display(date), 'unverified', [WARNINGS.likeExpiry])
  return answer(display(date), 'verified', [])
}
