// Dates and times for guest and admin pages, always in Sofia time. Built from fixed month and weekday names
// rather than Intl's, so the server and every browser write exactly the same text (no hydration mismatch).
import { sofiaDateOf, sofiaTimeOf } from '#/shared/sofia-time'
import type { Locale } from './i18n'

const MONTHS: Readonly<Record<Locale, ReadonlyArray<string>>> = {
  en: [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ],
  bg: [
    'яну',
    'фев',
    'мар',
    'апр',
    'май',
    'юни',
    'юли',
    'авг',
    'сеп',
    'окт',
    'ное',
    'дек',
  ],
}

// Sunday first, as Date.getUTCDay counts.
const WEEKDAYS: Readonly<Record<Locale, ReadonlyArray<string>>> = {
  en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  bg: ['нд', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'],
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/

export interface DayFormatOptions {
  /** Adds the year, for dates that may not be this year (admin history). */
  readonly withYear?: boolean
}

/** A calendar day ('YYYY-MM-DD') as 'Fri 12 Dec' or 'пт, 12 дек' (with the year if asked). */
export function formatDay(
  day: string,
  locale: Locale,
  options: DayFormatOptions = {},
): string {
  const match = DAY.exec(day)
  if (!match) throw new Error('A day must be YYYY-MM-DD')
  const [year, month, date] = [
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
  ]
  const weekday = new Date(Date.UTC(2000, 0, 1))
  weekday.setUTCFullYear(year, month - 1, date)
  if (weekday.getUTCMonth() !== month - 1 || weekday.getUTCDate() !== date) {
    throw new Error('A day must be a real date')
  }
  const weekdayName = WEEKDAYS[locale][weekday.getUTCDay()] ?? ''
  const monthName = MONTHS[locale][month - 1] ?? ''
  const yearPart = options.withYear ? ` ${year}` : ''
  return locale === 'bg'
    ? `${weekdayName}, ${date} ${monthName}${yearPart}`
    : `${weekdayName} ${date} ${monthName}${yearPart}`
}

/** An instant as Sofia day and time: 'Fri 12 Dec, 15:00' or 'пт, 12 дек, 15:00'. */
export function formatSofiaDateTime(
  instant: Date,
  locale: Locale,
  options: DayFormatOptions = {},
): string {
  return `${formatDay(sofiaDateOf(instant), locale, options)}, ${sofiaTimeOf(instant)}`
}
