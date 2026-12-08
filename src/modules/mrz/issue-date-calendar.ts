// Calendar arithmetic on ISO dates (`YYYY-MM-DD`) for working out the date of issue. UTC, so no time zone can shift a day.

const pad = (value: number): string => String(value).padStart(2, '0')
const isoOf = (year: number, month: number, day: number): string =>
  `${year}-${pad(month)}-${pad(day)}`

const isLeap = (year: number): boolean =>
  (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0

const parts = (isoDate: string): readonly [number, number, number] => {
  const [year = 0, month = 0, day = 0] = isoDate.split('-').map(Number)
  return [year, month, day]
}

/**
 * Days whose anniversary `years` years later is the expiry date. Usually the same day; an anniversary of 29 February
 * in a common year falls on 28 February or 1 March, so those expiry dates may also come from a 29 February.
 */
export function issueDaysBefore(
  expiryDate: string,
  years: number,
): readonly string[] {
  const [year, month, day] = parts(expiryDate)
  const issueYear = year - years
  const leapDay = isoOf(issueYear, 2, 29)
  if (month === 2 && day === 29) return isLeap(issueYear) ? [leapDay] : []
  const sameDay = isoOf(issueYear, month, day)
  const mayBeLeapDay =
    isLeap(issueYear) &&
    !isLeap(year) &&
    ((month === 2 && day === 28) || (month === 3 && day === 1))
  return mayBeLeapDay ? [sameDay, leapDay] : [sameDay]
}
