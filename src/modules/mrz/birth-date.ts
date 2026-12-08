// Full dates from the two-digit years of an MRZ: the birth date (century rule) and the expiry date.
import { egnBirthDate, hasValidEgnChecksum } from '#/shared/egn'
import type { IsoDate, ParsedMrz } from './types'

export type BirthDateWarning = 'birthDateIncomplete' | 'birthYearOver120'

export interface BirthDateResult {
  /** `YYYY-MM-DD`, or '' when the document does not give a whole, real date. */
  readonly date: IsoDate | ''
  readonly warnings: readonly BirthDateWarning[]
}

const MAX_AGE_YEARS = 120
const YEARS_PER_CENTURY = 100
/** How many centuries back to look for a year in which the date exists (29 February is missing in 1900). */
const MAX_CENTURIES_BACK = 4
/** An MRZ expiry more than this far ahead of today is read as last century (the MRZ gives only two digits). */
const MAX_EXPIRY_AHEAD_YEARS = 50
const YYMMDD = /^(\d{2})(\d{2})(\d{2})$/

const pad = (value: number): string => String(value).padStart(2, '0')
const toIso = (year: number, month: number, day: number): IsoDate =>
  `${String(year).padStart(4, '0')}-${pad(month)}-${pad(day)}`

/** Does the calendar have this day (rejects 31 February and the like)? */
function isRealDate(year: number, month: number, day: number): boolean {
  const date = new Date(Date.UTC(year, month - 1, day))
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  )
}

interface BirthInput {
  /** The MRZ birth date, YYMMDD. */
  readonly yymmdd: string | null | undefined
  /** The Bulgarian personal number, '' when there is none. */
  readonly egn: string
  /** The verified expiry date, '' when unknown: a holder cannot be born on or after it. */
  readonly expiryDate: IsoDate | ''
  readonly today: IsoDate
}

/**
 * The latest century that puts the birth neither in the future nor on or after the expiry date, in a year where the
 * date exists. Without a warning: moving a two-digit year back to the 1900s is the normal case for adults and the
 * guest confirms the date anyway.
 */
function latestPossibleYear(
  yy: number,
  month: number,
  day: number,
  input: BirthInput,
): number | null {
  const startYear =
    Math.floor(Number(input.today.slice(0, 4)) / YEARS_PER_CENTURY) *
      YEARS_PER_CENTURY +
    yy
  const years = Array.from(
    { length: MAX_CENTURIES_BACK },
    (_, back) => startYear - back * YEARS_PER_CENTURY,
  )
  return (
    years.find((year) => {
      if (!isRealDate(year, month, day)) return false
      const iso = toIso(year, month, day)
      return iso <= input.today && (!input.expiryDate || iso < input.expiryDate)
    }) ?? null
  )
}

/** The birth date inside a valid ЕГН as numbers, or null when there is no ЕГН, its checksum fails or its date is not real. */
function egnBirthParts(
  egn: string | null | undefined,
): { year: number; month: number; day: number } | null {
  const iso = egn && hasValidEgnChecksum(egn) ? egnBirthDate(egn) : null
  if (!iso) return null
  return {
    year: Number(iso.slice(0, 4)),
    month: Number(iso.slice(5, 7)),
    day: Number(iso.slice(8, 10)),
  }
}

/**
 * The birth date. A Bulgarian's valid ЕГН that matches the MRZ date settles the century; for everyone else the
 * century rule above applies. A date that is not whole or does not exist asks the guest.
 */
export function resolveBirthDate(input: BirthInput): BirthDateResult {
  const parts = YYMMDD.exec(input.yymmdd ?? '')
  if (!parts) return { date: '', warnings: ['birthDateIncomplete'] }
  const [yy, month, day] = [
    Number(parts[1]),
    Number(parts[2]),
    Number(parts[3]),
  ]
  const fromEgn = egnBirthParts(input.egn)
  const egnMatches =
    fromEgn !== null &&
    fromEgn.year % YEARS_PER_CENTURY === yy &&
    fromEgn.month === month &&
    fromEgn.day === day
  const year = egnMatches
    ? fromEgn.year
    : latestPossibleYear(yy, month, day, input)
  if (year === null || !isRealDate(year, month, day))
    return { date: '', warnings: ['birthDateIncomplete'] }
  const tooOld = Number(input.today.slice(0, 4)) - year > MAX_AGE_YEARS
  return {
    date: toIso(year, month, day),
    warnings: tooOld ? ['birthYearOver120'] : [],
  }
}

/**
 * The expiry date as an ISO date, in the century that does not put it more than 50 years ahead. Only when the check
 * digits verified the reading and the day exists: otherwise it may be misread, and '' is returned. It is used on the
 * phone only and is never stored.
 */
export function expiryDateOf(mrz: ParsedMrz, today: IsoDate): IsoDate | '' {
  const parts = YYMMDD.exec(mrz.fields.expirationDate ?? '')
  if (!parts || !mrz.valid) return ''
  const thisCentury = 2000 + Number(parts[1])
  const year =
    thisCentury > Number(today.slice(0, 4)) + MAX_EXPIRY_AHEAD_YEARS
      ? thisCentury - YEARS_PER_CENTURY
      : thisCentury
  const [month, day] = [Number(parts[2]), Number(parts[3])]
  // The check digits do not prove the day exists (a double misread can give 31 April); the date of issue is
  // worked out from this one, so only a real day is given.
  return isRealDate(year, month, day) ? toIso(year, month, day) : ''
}
