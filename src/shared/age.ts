// Whole-year age on a given day, from 'YYYY-MM-DD' strings. No clock: the day to measure on is passed in.

const LEAP_DAY = '02-29'
const LEAP_DAY_IN_COMMON_YEAR = '02-28'

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
}

/**
 * Whole years between two days. A 29 February birthday counts from 28 February in a year without one: that makes
 * the person a year older a day earlier, the stricter reading for a legal register (more fields asked, never fewer).
 * Both days must already be valid calendar days (see isCalendarDay in sofia-time).
 */
export function ageOn(birthDate: string, day: string): number {
  const dayYear = Number(day.slice(0, 4))
  const birthMonthDay = birthDate.slice(5)
  const birthdayThisYear =
    birthMonthDay === LEAP_DAY && !isLeapYear(dayYear)
      ? LEAP_DAY_IN_COMMON_YEAR
      : birthMonthDay
  const years = dayYear - Number(birthDate.slice(0, 4))
  return day.slice(5) < birthdayThisYear ? years - 1 : years
}
