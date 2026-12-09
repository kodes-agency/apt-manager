// How long the privacy notice says a kind of data is kept, from the retention settings in days. Pure.
//
// Whole years where the days are that many calendar years: a year is 365 days, plus a day for each 29 February the
// years can hold, plus one day because the nightly purge removes the data early on the day after. So 730 to 732 days
// read "2 years", and 732 (the default, decision 88) keeps the data through the anniversary in every case. Whole
// months where the days are that many 30- to 31-day months (90 days read "3 months"). Any other number stays days, so
// the notice never claims a period the setting does not hold.

export type PeriodKey =
  | 'periodYear'
  | 'periodYears'
  | 'periodMonth'
  | 'periodMonths'
  | 'periodDay'
  | 'periodDays'

export interface Period {
  /** The message that words it (`{count} years` and the like, in both languages). */
  readonly key: PeriodKey
  readonly count: number
}

const DAYS_PER_YEAR = 365
const LEAP_EVERY_YEARS = 4
const PURGE_NIGHT_DAYS = 1
const MONTHS_PER_YEAR = 12
const SHORTEST_MONTH_DAYS = 30
const LONGEST_MONTH_DAYS = 31

function wholeYears(days: number): number | null {
  const years = Math.floor(days / DAYS_PER_YEAR)
  if (years < 1) return null
  const extra = days - years * DAYS_PER_YEAR
  const allowed = Math.ceil(years / LEAP_EVERY_YEARS) + PURGE_NIGHT_DAYS
  return extra <= allowed ? years : null
}

function wholeMonths(days: number): number | null {
  const months = Math.round(days / SHORTEST_MONTH_DAYS)
  if (months < 1 || months >= MONTHS_PER_YEAR) return null
  const isWithin =
    days >= months * SHORTEST_MONTH_DAYS && days <= months * LONGEST_MONTH_DAYS
  return isWithin ? months : null
}

export function periodOf(days: number): Period {
  const years = wholeYears(days)
  if (years !== null)
    return { key: years === 1 ? 'periodYear' : 'periodYears', count: years }
  const months = wholeMonths(days)
  if (months !== null)
    return {
      key: months === 1 ? 'periodMonth' : 'periodMonths',
      count: months,
    }
  return { key: days === 1 ? 'periodDay' : 'periodDays', count: days }
}
