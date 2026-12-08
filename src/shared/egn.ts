// The Bulgarian personal number (ЕГН): format, checksum, and the birth date and sex it encodes. The format is a hard
// rule; the checksum, date and sex only feed warnings, because ЕСТИ and real documents have shown odd values.
import { isCalendarDay } from '#/shared/sofia-time'

const EGN_FORMAT = /^[0-9]{10}$/
const CHECKSUM_WEIGHTS: readonly number[] = [2, 4, 8, 5, 10, 9, 7, 3, 6]
const CHECKSUM_MODULUS = 11
const MONTH_OFFSET_1800S = 20
const MONTH_OFFSET_2000S = 40
const MAX_MONTH_WITHOUT_OFFSET = 12

/** Exactly ten ASCII digits. */
export function isEgnFormat(value: string): boolean {
  return EGN_FORMAT.test(value)
}

/** True when the tenth digit equals the weighted sum of the first nine, mod 11 (a remainder of 10 counts as 0). */
export function hasValidEgnChecksum(egn: string): boolean {
  if (!isEgnFormat(egn)) return false
  const sum = CHECKSUM_WEIGHTS.reduce(
    (total, weight, index) => total + weight * Number(egn[index]),
    0,
  )
  const remainder = sum % CHECKSUM_MODULUS
  return (remainder === 10 ? 0 : remainder) === Number(egn[9])
}

/** The century and calendar month: the month field is shifted by 20 for the 1800s and by 40 for the 2000s. */
function centuryAndMonth(
  rawMonth: number,
): { century: number; month: number } | null {
  if (rawMonth >= 1 && rawMonth <= MAX_MONTH_WITHOUT_OFFSET)
    return { century: 1900, month: rawMonth }
  const without1800s = rawMonth - MONTH_OFFSET_1800S
  if (without1800s >= 1 && without1800s <= MAX_MONTH_WITHOUT_OFFSET)
    return { century: 1800, month: without1800s }
  const without2000s = rawMonth - MONTH_OFFSET_2000S
  if (without2000s >= 1 && without2000s <= MAX_MONTH_WITHOUT_OFFSET)
    return { century: 2000, month: without2000s }
  return null
}

/** The birth date (`YYYY-MM-DD`) encoded in the first six digits, or null if the digits are not a real date. */
export function egnBirthDate(egn: string): string | null {
  if (!isEgnFormat(egn)) return null
  const parts = centuryAndMonth(Number(egn.slice(2, 4)))
  if (!parts) return null
  const year = String(parts.century + Number(egn.slice(0, 2))).padStart(4, '0')
  const candidate = `${year}-${String(parts.month).padStart(2, '0')}-${egn.slice(4, 6)}`
  // Rejects days that do not exist (30 February, day 00).
  return isCalendarDay(candidate) ? candidate : null
}

/** The sex encoded in the ninth digit: even is male, odd is female. */
export function egnSex(egn: string): 'M' | 'F' | null {
  if (!isEgnFormat(egn)) return null
  return Number(egn[8]) % 2 === 0 ? 'M' : 'F'
}
