// Pure MRZ helpers: OCR text -> MRZ lines -> validated parse -> ЕСТИ field mapping.
// No I/O and no DOM, so it runs the same in the browser and in Node tests.
import { parse } from 'mrz'
import { ALPHA3_TO_ALPHA2 } from './alpha3-to-alpha2.js'

const MRZ_CHARS = /[^A-Z0-9<]/g
const LOOKALIKES_OF_FILLER = /[«‹(\[{]/g
const LENGTH_TOLERANCE = 2
const MAX_AGE_YEARS = 120
/** Longest IdentityDocumentNumber the ЕСТИ CSV accepts; a TD1 overflow number can reach 22 characters. */
const MAX_DOCUMENT_NUMBER_LENGTH = 20

/**
 * Supported layouts. `nameLine` is the index of the line holding the name: no check digit covers it.
 * @typedef {{ format: 'TD1' | 'TD2' | 'TD3', lineCount: number, lineLength: number, nameLine: number }} Layout
 */
const LAYOUTS = Object.freeze([
  { format: 'TD1', lineCount: 3, lineLength: 30, nameLine: 2 },
  { format: 'TD3', lineCount: 2, lineLength: 44, nameLine: 0 },
  { format: 'TD2', lineCount: 2, lineLength: 36, nameLine: 0 },
])

/**
 * Uppercase, drop spaces, map filler look-alikes to "<", keep only MRZ characters, drop empty lines.
 * @param {string} text
 * @returns {string[]}
 */
export function cleanOcrText(text) {
  return String(text)
    .split(/\r?\n/)
    .map((line) => line.toUpperCase().replace(/\s+/g, '').replace(LOOKALIKES_OF_FILLER, '<').replace(MRZ_CHARS, ''))
    .filter((line) => line.length > 0)
}

/**
 * Ways to bring a line to the exact length: pad on the right, or drop extra characters on the right or the left.
 * @param {string} line
 * @param {number} length
 * @returns {string[]}
 */
function lengthVariants(line, length) {
  if (line.length === length) return [line]
  if (line.length < length) return [line + '<'.repeat(length - line.length)]
  return [...new Set([line.slice(0, length), line.slice(line.length - length)])]
}

/** @param {string[][]} lists @returns {string[][]} */
function combinations(lists) {
  return lists.reduce((acc, options) => acc.flatMap((prefix) => options.map((option) => [...prefix, option])), [[]])
}

/**
 * @typedef {{ format: string, lines: string[], originalLines: string[], nameLine: number }} Candidate
 * Every window of consecutive lines that fits a known MRZ layout, in every length repair.
 * @param {string[]} lines
 * @returns {Candidate[]}
 */
export function findMrzCandidates(lines) {
  return LAYOUTS.flatMap(({ format, lineCount, lineLength, nameLine }) =>
    lines
      .map((_, start) => lines.slice(start, start + lineCount))
      .filter((window) => window.length === lineCount)
      .filter((window) => window.every((line) => Math.abs(line.length - lineLength) <= LENGTH_TOLERANCE))
      .flatMap((window) =>
        combinations(window.map((line) => lengthVariants(line, lineLength))).map((repaired) => ({
          format,
          lines: repaired,
          originalLines: window,
          nameLine,
        })),
      ),
  )
}

/**
 * mrz 5.0.2 marks a sex other than M, F or "<" (such as X, "unspecified" in ICAO 9303, or a misread letter)
 * as an invalid field with `fields.sex === null`. No check digit covers sex, so it never makes the rest of the
 * reading untrustworthy: it is treated as unspecified and the guest is asked.
 */
const UNCHECKED_FIELDS = Object.freeze(['sex'])

/**
 * The side a line was cut on to fit its layout: 'left' or 'right', or null when it was not cut or either cut fits.
 * @param {string} original
 * @param {string} repaired
 * @returns {'left' | 'right' | null}
 */
function cutSide(original, repaired) {
  if (original.length <= repaired.length) return null
  const cutLeft = original.endsWith(repaired)
  if (cutLeft === original.startsWith(repaired)) return null
  return cutLeft ? 'left' : 'right'
}

/**
 * The stray text cut from the other code lines (their check digits chose the cut), when every one of them lost the
 * same text on the same side: a mark before or after all the lines, such as the card edge or a finger. Null when no
 * other line was cut, or they were cut differently.
 * @param {Candidate} candidate
 * @returns {{ side: 'left' | 'right', text: string } | null}
 */
function strayOfOtherLines(candidate) {
  const cuts = candidate.lines
    .map((line, index) => ({ line, index, original: candidate.originalLines[index] || '' }))
    .filter(({ index }) => index !== candidate.nameLine)
    .map(({ line, original }) => ({ line, original, side: cutSide(original, line) }))
    .filter(({ side }) => side)
    .map(({ line, original, side }) => ({ side, text: side === 'left' ? original.slice(0, original.length - line.length) : original.slice(line.length) }))
  const [first] = cuts
  return first && cuts.every((cut) => cut.side === first.side && cut.text === first.text) ? first : null
}

/**
 * `personalNumberCheckOk` is true when the TD3 personal number field has its own valid check digit.
 * `nameLineAsRead`: the name line as OCR read it, before any length repair. `nameCutUnlikeOthers`: the name line still
 * carries the stray text the check digits cut from the other lines, but was cut on the other side.
 * @typedef {{ format: string, valid: boolean, fields: Record<string, string | null>, documentNumber: string | null,
 *   invalidFields: string[], lines: string[], nameLineRepaired: boolean, nameMayBeTruncated: boolean,
 *   personalNumberCheckOk: boolean, nameLineAsRead: string, nameCutUnlikeOthers: boolean }} MrzResult
 * @param {Candidate} candidate
 * @returns {MrzResult | null}
 */
function tryParse(candidate) {
  try {
    const result = parse(candidate.lines, { autocorrect: true })
    // mrz routes any 2 × 36 block with digits at positions 30-35 to the French ID parser; real ones start IDFRA
    if (result.format === 'FRENCH_NATIONAL_ID' && !candidate.lines[0].startsWith('IDFRA')) return null
    const failed = result.details.filter((detail) => !detail.valid).map((detail) => detail.field)
    const invalidFields = failed.filter((field) => !UNCHECKED_FIELDS.includes(field))
    const originalNameLine = candidate.originalLines[candidate.nameLine] || ''
    const repairedNameLine = candidate.lines[candidate.nameLine] || ''
    const stray = strayOfOtherLines(candidate)
    const nameSide = cutSide(originalNameLine, repairedNameLine)
    const carriesStray = Boolean(stray) && (stray.side === 'left' ? originalNameLine.startsWith(stray.text) : originalNameLine.endsWith(stray.text))
    return {
      format: result.format,
      valid: result.valid || (failed.length > 0 && invalidFields.length === 0),
      fields: result.fields,
      documentNumber: result.documentNumber ?? result.fields.documentNumber ?? null,
      invalidFields,
      lines: candidate.lines,
      nameLineRepaired: originalNameLine !== repairedNameLine,
      nameMayBeTruncated: originalNameLine.length >= repairedNameLine.length && /[A-Z]$/.test(repairedNameLine),
      personalNumberCheckOk: result.details.some((detail) => detail.field === 'personalNumberCheckDigit' && detail.valid),
      nameLineAsRead: originalNameLine,
      // The code lines share their margins, so a mark beside them reaches every line; an extra filler is cut anyway
      nameCutUnlikeOthers: carriesStray && Boolean(nameSide) && nameSide !== stray.side,
    }
  } catch {
    return null
  }
}

/**
 * Fewer invalid fields first; among equals, a name line cut on the same side as the lines the check digits repaired
 * (no check digit can choose its side), then an unrepaired name line.
 */
function rank(a, b) {
  return (
    a.invalidFields.length - b.invalidFields.length ||
    Number(a.nameCutUnlikeOthers) - Number(b.nameCutUnlikeOthers) ||
    Number(a.nameLineRepaired) - Number(b.nameLineRepaired)
  )
}

/**
 * Best parse of the MRZ in OCR text: a fully valid one (preferring an unrepaired name line), else the one
 * with the fewest invalid fields. Returns null when nothing looks like an MRZ.
 * @param {string} text
 * @returns {MrzResult | null}
 */
export function parseMrzText(text) {
  const parsed = findMrzCandidates(cleanOcrText(text)).map(tryParse).filter(Boolean)
  if (parsed.length === 0) return null
  return [...parsed].sort(rank)[0]
}

const EGN_WEIGHTS = Object.freeze([2, 4, 8, 5, 10, 9, 7, 3, 6])

/**
 * Bulgarian personal number (ЕГН) checksum: weighted sum mod 11, 10 counts as 0.
 * @param {string} egn
 * @returns {boolean}
 */
export function egnIsValid(egn) {
  if (!/^\d{10}$/.test(String(egn))) return false
  const digits = [...String(egn)].map(Number)
  const sum = EGN_WEIGHTS.reduce((acc, weight, index) => acc + weight * digits[index], 0)
  return (sum % 11) % 10 === digits[9]
}

/** The ЕГН encodes the birth date; month +40 means the 2000s, +20 the 1800s. */
function birthFromEgn(egn) {
  const yy = Number(egn.slice(0, 2))
  const rawMonth = Number(egn.slice(2, 4))
  const century = rawMonth > 40 ? 2000 : rawMonth > 20 ? 1800 : 1900
  const month = rawMonth > 40 ? rawMonth - 40 : rawMonth > 20 ? rawMonth - 20 : rawMonth
  return { year: century + yy, month, day: Number(egn.slice(4, 6)) }
}

function isoDate(year, month, day) {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/**
 * Resolve the YYMMDD birth date to a full date. Bulgarians: from a valid ЕГН that matches the MRZ date.
 * Others: the latest century that does not put the birth in the future, without a warning, because that
 * is the normal case for adults and the guest confirms the date anyway.
 * @returns {{ date: string, warnings: string[] }} date as DD.MM.YYYY or '' when unknown
 */
function resolveBirthDate(yymmdd, egn, today) {
  if (!/^\d{6}$/.test(String(yymmdd || ''))) {
    return { date: '', warnings: ['Birth date is incomplete in the document: ask the guest.'] }
  }
  const yy = Number(yymmdd.slice(0, 2))
  const month = Number(yymmdd.slice(2, 4))
  const day = Number(yymmdd.slice(4, 6))
  const fromEgn = egn && egnIsValid(egn) ? birthFromEgn(egn) : null
  const egnMatches = fromEgn && fromEgn.year % 100 === yy && fromEgn.month === month && fromEgn.day === day
  const todayYear = Number(today.slice(0, 4))
  const sameCentury = Math.floor(todayYear / 100) * 100 + yy
  const notInFuture = isoDate(sameCentury, month, day) > today ? sameCentury - 100 : sameCentury
  const year = egnMatches ? fromEgn.year : notInFuture
  const warnings = todayYear - year > MAX_AGE_YEARS ? ['Check the birth year: the guest would be over 120.'] : []
  return { date: `${String(day).padStart(2, '0')}.${String(month).padStart(2, '0')}.${year}`, warnings }
}

/** @returns {{ code: '' | 'PAS' | 'ICA', warning: string | null }} */
function documentType(documentCode) {
  const code = String(documentCode || '')
  if (code.startsWith('P')) return { code: 'PAS', warning: null }
  if (/^[IAC]R/.test(code)) return { code: 'ICA', warning: 'This looks like a residence permit: check how ЕСТИ should record it.' }
  if (/^[IAC]/.test(code)) return { code: 'ICA', warning: null }
  return { code: '', warning: 'This is not a passport or ID card: ask the guest for one.' }
}

/** ICAO 9303 nationality codes that are not a citizenship: stateless, refugees, unspecified, UN and EU staff. */
const NON_CITIZENSHIP_CODES = Object.freeze(['XXA', 'XXB', 'XXC', 'XXX', 'UNO', 'UNA', 'UNK', 'EUE'])
/** British nationals without British citizenship (overseas territories, national (overseas), overseas, subject, protected). */
const BRITISH_NON_CITIZEN_CODES = Object.freeze(['GBD', 'GBN', 'GBO', 'GBS', 'GBP'])
/** ICAO 9303 writes Germany as "D"; everything else uses ISO 3166-1 alpha-3. */
const MRZ_TO_ALPHA3 = Object.freeze({ D: 'DEU' })
/** @param {unknown} code @returns {string} */
const toAlpha3 = (code) => {
  const text = String(code || '')
  return Object.hasOwn(MRZ_TO_ALPHA3, text) ? MRZ_TO_ALPHA3[text] : text
}
const ASK_CITIZENSHIP = 'Citizenship is not in the document: ask the guest'
const UNKNOWN_CITIZENSHIP = 'Citizenship code is not a known country: ask the guest.'

/**
 * Citizenship (ISO alpha-3) from the MRZ nationality code, or '' when the code is not a citizenship. Allowlist: only
 * a code that is a known country (ISO 3166-1, or the ICAO "D") counts; organisations (XBA, XIM, XCC, XCO, XEC, XPO,
 * XOM ...), RKS and any other code ask the guest.
 * @param {string} nationalityCode
 * @returns {{ citizenship: string, warning: string | null }}
 */
function citizenshipOf(nationalityCode) {
  if (!nationalityCode || NON_CITIZENSHIP_CODES.includes(nationalityCode)) {
    return { citizenship: '', warning: `${ASK_CITIZENSHIP}.` }
  }
  if (BRITISH_NON_CITIZEN_CODES.includes(nationalityCode)) {
    return { citizenship: '', warning: `${ASK_CITIZENSHIP} (they may be a British national without British citizenship).` }
  }
  const alpha3 = toAlpha3(nationalityCode)
  if (!Object.hasOwn(ALPHA3_TO_ALPHA2, alpha3)) return { citizenship: '', warning: UNKNOWN_CITIZENSHIP }
  return { citizenship: alpha3, warning: null }
}

/** EU-27 (without Bulgaria, which has its own group), the other EEA states (IS, LI, NO) and Switzerland. */
const EU_EEA_CH = Object.freeze([
  'AUT', 'BEL', 'HRV', 'CYP', 'CZE', 'DNK', 'EST', 'FIN', 'FRA', 'DEU', 'GRC', 'HUN', 'IRL', 'ITA', 'LVA', 'LTU',
  'LUX', 'MLT', 'NLD', 'POL', 'PRT', 'ROU', 'SVK', 'SVN', 'ESP', 'SWE', 'ISL', 'LIE', 'NOR', 'CHE',
])
/**
 * The 38 OECD member states as of 2026. The rule this serves is about states applying the OECD Codes of
 * Liberalisation; whether that list matches the membership exactly is unconfirmed.
 */
const OECD = Object.freeze([
  'AUS', 'AUT', 'BEL', 'CAN', 'CHL', 'COL', 'CRI', 'CZE', 'DNK', 'EST', 'FIN', 'FRA', 'DEU', 'GRC', 'HUN', 'ISL',
  'IRL', 'ISR', 'ITA', 'JPN', 'KOR', 'LVA', 'LTU', 'LUX', 'MEX', 'NLD', 'NZL', 'NOR', 'POL', 'PRT', 'SVK', 'SVN',
  'ESP', 'SWE', 'CHE', 'TUR', 'GBR', 'USA',
])
const ISSUE_DATE_GROUPS = Object.freeze(['BG', 'EU_EEA_CH', 'OECD'])

/**
 * Which ЕСТИ rule group a citizenship falls in. Anything that is not a known country code (empty, stateless,
 * refugee, British non-citizen, unreadable) is UNKNOWN. Accepts the ICAO "D" for Germany.
 * @param {string | null | undefined} alpha3
 * @returns {'BG' | 'EU_EEA_CH' | 'OECD' | 'OTHER' | 'UNKNOWN'}
 */
export function citizenshipGroup(alpha3) {
  const code = toAlpha3(alpha3)
  if (code === 'BGR') return 'BG'
  if (EU_EEA_CH.includes(code)) return 'EU_EEA_CH'
  if (OECD.includes(code)) return 'OECD'
  return Object.hasOwn(ALPHA3_TO_ALPHA2, code) ? 'OTHER' : 'UNKNOWN'
}

/**
 * A personal number that only fills the field: all zeros (or empty), or with a filler inside it ("<", which mrz
 * reports as a space).
 */
const isPlaceholderNumber = (number) => /^0*$/.test(number) || /[<\s]/.test(number)

/**
 * A foreigner's TD3 personal number, only when its own check digit passes and it is not a placeholder. It is for the
 * host's own register and never goes into IdentityNumber (the ЕГН column). TD1 optional data is not used: its
 * meaning varies.
 * @param {MrzResult} result
 * @returns {string}
 */
function foreignPersonalNumberOf(result) {
  if (result.format !== 'TD3' || result.personalNumberCheckOk !== true) return ''
  const number = String(result.fields.personalNumber || '').replace(/[<\s]+$/, '')
  return isPlaceholderNumber(number) ? '' : number
}

function personalNumberOf(result) {
  const raw = result.format === 'TD3' ? result.fields.personalNumber : result.fields.optional2
  const digits = String(raw || '').replace(/<.*$/, '')
  return /^\d{10}$/.test(digits) && !isPlaceholderNumber(digits) ? digits : ''
}

/**
 * Map a parsed MRZ to the ЕСТИ CSV columns. Bulgarians must type their names in Cyrillic, so only the
 * Latin spelling is returned as a hint for them. Besides the CSV columns: `citizenship` is ISO alpha-3 or ''
 * when the document holds no citizenship (the raw MRZ code stays in `nationalityCode`), `citizenshipGroup`
 * comes from {@link citizenshipGroup}, `issueDateRequired` is true for BG, EU_EEA_CH and OECD, false for
 * OTHER and null while the citizenship is unknown, and `foreignPersonalNumber` is a foreigner's check-digit
 * verified TD3 personal number for the host's own register only.
 * @param {MrzResult} result
 * @param {{ today: string }} options today as YYYY-MM-DD
 */
export function toEstiFields(result, { today }) {
  const { fields } = result
  const nationalityCode = String(fields.nationality || '')
  const { citizenship, warning: citizenshipWarning } = citizenshipOf(nationalityCode)
  const isBulgarian = citizenship === 'BGR'
  const group = citizenshipGroup(citizenship)
  const egn = isBulgarian ? personalNumberOf(result) : ''
  const birth = resolveBirthDate(fields.birthDate, egn, today)
  const givenNames = String(fields.firstName || '').trim().split(/\s+/).filter(Boolean)
  const lastName = String(fields.lastName || '')
  const sex = fields.sex === 'female' ? 'F' : fields.sex === 'male' ? 'M' : ''
  const docType = documentType(fields.documentCode)
  const documentNumber = String(result.documentNumber || '')
  const warnings = [
    ...(result.valid ? [] : [`Not verified by the check digits (${result.invalidFields.join(', ')}): retake the photo.`]),
    ...(docType.warning ? [docType.warning] : []),
    ...(citizenshipWarning ? [citizenshipWarning] : []),
    ...(documentNumber.length > MAX_DOCUMENT_NUMBER_LENGTH
      ? [`Document number is longer than ${MAX_DOCUMENT_NUMBER_LENGTH} characters, the ЕСТИ maximum: check how to enter it.`]
      : []),
    ...(sex ? [] : ['Sex is not given as M or F in the document: ask the guest.']),
    ...(lastName && givenNames.length === 0
      ? ['Only one name in the document: ЕСТИ needs both a first and a last name — check with the guest.']
      : []),
    ...(!lastName && givenNames.length === 0 ? ["No name in the code strip: type the guest's names."] : []),
    ...(result.nameLineRepaired ? ['The name line was hard to read: check the name carefully.'] : []),
    ...(result.nameMayBeTruncated ? ['Name may be shortened in the code strip: check the full printed name.'] : []),
    ...(isBulgarian && !egn ? ['ЕГН could not be read: type it.'] : []),
    ...(egn && !egnIsValid(egn) ? ['ЕГН checksum does not match: check the number.'] : []),
    ...birth.warnings,
    ...(ALPHA3_TO_ALPHA2[fields.issuingState] ? [] : ['Issuing country has no ISO code: enter it by hand.']),
  ]
  return Object.freeze({
    citizenship,
    nationalityCode,
    citizenshipGroup: group,
    issueDateRequired: group === 'UNKNOWN' ? null : ISSUE_DATE_GROUPS.includes(group),
    needsCyrillicNames: isBulgarian,
    FirstName: isBulgarian ? '' : givenNames.join(' '),
    MiddleName: '',
    LastName: isBulgarian ? '' : lastName,
    latinFirstName: givenNames[0] || '',
    latinMiddleName: givenNames.slice(1).join(' '),
    latinLastName: lastName,
    BirthDate: birth.date,
    GenderTypeCode: sex,
    IdentityDocumentTypeCode: docType.code,
    IdentityDocumentNumber: documentNumber,
    IdentityDocumentCountryCode: ALPHA3_TO_ALPHA2[fields.issuingState] || '',
    IdentityNumber: egn,
    foreignPersonalNumber: isBulgarian ? '' : foreignPersonalNumberOf(result),
    egnChecksumOk: egn ? egnIsValid(egn) : null,
    warnings: Object.freeze(warnings),
  })
}

/** An MRZ expiry more than this far ahead of today is read as last century (the MRZ gives only two digits). */
const MAX_EXPIRY_AHEAD_YEARS = 50
const ESTI_DATE = /^(\d{2})\.(\d{2})\.(\d{4})$/

/**
 * Birth and expiry dates as ISO dates, for checking a printed date of issue. The birth date is the one resolved for
 * ЕСТИ (DD.MM.YYYY); the expiry date only when the check digits verified the MRZ, in the century that does not put
 * it more than 50 years ahead. A date the MRZ does not give in full, or did not verify, is left empty, so nothing
 * can be verified against it. `expiryPrinted` is true for a passport data page (TD3), where the expiry date is
 * printed in the area the date of issue is read from (an ID card prints it on the other side).
 * @param {MrzResult} result
 * @param {{ BirthDate: string }} esti fields from {@link toEstiFields}
 * @param {string} today YYYY-MM-DD
 * @returns {Readonly<{ birthDate: string, expiryDate: string, today: string, expiryPrinted: boolean }>}
 */
export function issueDateContext(result, esti, today) {
  const birth = ESTI_DATE.exec(String(esti.BirthDate || ''))
  const expiry = /^(\d{2})(\d{2})(\d{2})$/.exec(String(result.fields.expirationDate || ''))
  const thisCentury = expiry ? 2000 + Number(expiry[1]) : 0
  const expiryYear = thisCentury > Number(today.slice(0, 4)) + MAX_EXPIRY_AHEAD_YEARS ? thisCentury - 100 : thisCentury
  return Object.freeze({
    birthDate: birth ? `${birth[3]}-${birth[2]}-${birth[1]}` : '',
    expiryDate: expiry && result.valid ? `${expiryYear}-${expiry[2]}-${expiry[3]}` : '',
    today,
    expiryPrinted: result.format === 'TD3',
  })
}

/**
 * What to do about the printed date of issue: 'notRequired' when the citizenship's ЕСТИ group does not need it (no
 * row, no read), 'skipped' when the check digits failed (the expiry date to check it against is not trustworthy),
 * otherwise 'read', including while the citizenship is unknown (it may be needed).
 * @param {MrzResult} result
 * @param {{ issueDateRequired: boolean | null }} esti fields from {@link toEstiFields}
 * @returns {'read' | 'skipped' | 'notRequired'}
 */
export function issueDateMode(result, esti) {
  if (esti.issueDateRequired === false) return 'notRequired'
  return result.valid ? 'read' : 'skipped'
}
