// Local time is Europe/Sofia; calendar days are 'YYYY-MM-DD' strings. Pure functions on Intl only: the instant is
// always passed in, never read from the clock here, so rules built on these stay testable.
//
// Clock changes (EU rule, at 01:00 UTC): on the last Sunday of March 03:00 becomes 04:00, so 03:00-03:59 never
// happens; on the last Sunday of October 04:00 becomes 03:00, so 03:00-03:59 happens twice. A wall time in the gap
// moves forward by the hour skipped (03:30 means 04:30 summer time); a repeated wall time means its first
// occurrence (summer time). This is the "compatible" choice of Temporal and RFC 5545.

/** The IANA name of the one zone the app works in, for the database's `at time zone` as well as for Intl. */
export const SOFIA_TIME_ZONE = 'Europe/Sofia'
const MS_PER_DAY = 86_400_000
const DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/
const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/

const sofiaParts = new Intl.DateTimeFormat('en-US', {
  timeZone: SOFIA_TIME_ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})

interface CalendarDay {
  readonly year: number
  readonly month: number
  readonly day: number
}

/** Milliseconds since the epoch for a UTC date and time; unlike Date.UTC, years 0-99 are not moved to 19xx. */
function utcMs(day: CalendarDay, hour = 0, minute = 0, second = 0): number {
  const date = new Date(0)
  date.setUTCFullYear(day.year, day.month - 1, day.day)
  date.setUTCHours(hour, minute, second, 0)
  return date.getTime()
}

function formatDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

/** The parts of a well-formed day string, or null; whether the day exists is checked by the caller. */
function dayParts(value: string): CalendarDay | null {
  const match = DAY_PATTERN.exec(value)
  return match
    ? { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) }
    : null
}

/** True for a strict 'YYYY-MM-DD' that is a real day (not 30 February). Never throws, whatever the input. */
export function isCalendarDay(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const parsed = dayParts(value)
  return parsed !== null && formatDay(utcMs(parsed)) === value
}

/** True for a strict 'HH:MM' from 00:00 to 23:59. Never throws, whatever the input. */
export function isWallTime(value: unknown): value is string {
  return typeof value === 'string' && TIME_PATTERN.test(value)
}

/** Errors say what is wrong, not the value: a calendar day can be a guest's birth date. */
function parseDay(value: string): CalendarDay {
  const parsed = isCalendarDay(value) ? dayParts(value) : null
  if (!parsed) {
    throw new Error('Not a calendar day (expected an existing YYYY-MM-DD)')
  }
  return parsed
}

function parseTime(value: string): { hour: number; minute: number } {
  const match = isWallTime(value) ? TIME_PATTERN.exec(value) : null
  if (!match) throw new Error('Not a time of day (expected HH:MM, 00:00-23:59)')
  return { hour: Number(match[1]), minute: Number(match[2]) }
}

function assertValidInstant(instant: Date): void {
  if (Number.isNaN(instant.getTime())) throw new Error('Invalid instant')
}

/** How far Sofia's wall clock is ahead of UTC at an instant, in milliseconds. */
function sofiaOffsetMs(ms: number): number {
  const parts = sofiaParts.formatToParts(new Date(ms))
  const field = (type: Intl.DateTimeFormatPartTypes): number => {
    const value = Number(parts.find((part) => part.type === type)?.value)
    // A missing part would turn every later date into NaN without a sound; stop here instead.
    if (!Number.isFinite(value)) throw new Error(`Intl gave no ${type} part`)
    return value
  }
  const wall = utcMs(
    { year: field('year'), month: field('month'), day: field('day') },
    field('hour'),
    field('minute'),
    field('second'),
  )
  return wall - Math.floor(ms / 1000) * 1000
}

/** The Sofia calendar day of an instant. */
export function sofiaDateOf(instant: Date): string {
  assertValidInstant(instant)
  const ms = instant.getTime()
  return formatDay(ms + sofiaOffsetMs(ms))
}

/** The Sofia wall-clock time ('HH:MM') of an instant, e.g. to show when a check-in happened. */
export function sofiaTimeOf(instant: Date): string {
  assertValidInstant(instant)
  const ms = instant.getTime()
  return new Date(ms + sofiaOffsetMs(ms)).toISOString().slice(11, 16)
}

/**
 * The instant of a Sofia wall-clock time ('HH:MM') on a calendar day. In the spring gap the time moves forward by
 * the hour skipped; in the autumn overlap the first occurrence wins (see the header).
 */
export function sofiaWallTime(day: string, time: string): Date {
  const { hour, minute } = parseTime(time)
  const naive = utcMs(parseDay(day), hour, minute)
  // Offsets a day either side cover both sides of any clock change on this day.
  const before = sofiaOffsetMs(naive - MS_PER_DAY)
  const after = sofiaOffsetMs(naive + MS_PER_DAY)
  const matches = [before, after]
    .map((offset) => naive - offset)
    .filter((ms) => naive - ms === sofiaOffsetMs(ms))
  // No match means the time is in the gap: reading it with the offset from before the change moves it forward.
  return new Date(matches.length > 0 ? Math.min(...matches) : naive - before)
}

/** The last millisecond of a Sofia calendar day (23:59:59.999 local), e.g. when a guest link expires. */
export function endOfSofiaDay(day: string): Date {
  return new Date(sofiaWallTime(addDays(day, 1), '00:00').getTime() - 1)
}

/** The calendar day `n` days after (or before, if negative) `day`. Clock changes do not matter here. */
export function addDays(day: string, n: number): string {
  const ms = utcMs(parseDay(day))
  if (!Number.isSafeInteger(n)) throw new Error('Days must be a whole number')
  return formatDay(ms + n * MS_PER_DAY)
}

/** Negative if `a` is before `b`, positive if after, 0 if the same day. */
export function compareDays(a: string, b: string): number {
  parseDay(a)
  parseDay(b)
  return a < b ? -1 : a > b ? 1 : 0
}
