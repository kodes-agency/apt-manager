import { describe, expect, test } from 'vitest'
import { formatDay, formatSofiaDateTime } from './format'

describe('formatDay', () => {
  test('writes the weekday, day and month in each language', () => {
    expect(formatDay('2026-12-11', 'en')).toBe('Fri 11 Dec')
    expect(formatDay('2026-12-11', 'bg')).toBe('пт, 11 дек')
  })

  test('adds the year when asked', () => {
    expect(formatDay('2027-01-03', 'en', { withYear: true })).toBe(
      'Sun 3 Jan 2027',
    )
    expect(formatDay('2027-01-03', 'bg', { withYear: true })).toBe(
      'нд, 3 яну 2027',
    )
  })

  test.each(['2026-02-30', '2026-13-01', '11.12.2026', ''])(
    'refuses %j',
    (day) => {
      expect(() => formatDay(day, 'en')).toThrow()
    },
  )
})

describe('formatSofiaDateTime', () => {
  test('uses Sofia time, in winter (UTC+2) and in summer (UTC+3)', () => {
    expect(formatSofiaDateTime(new Date('2026-12-11T13:00:00Z'), 'en')).toBe(
      'Fri 11 Dec, 15:00',
    )
    expect(formatSofiaDateTime(new Date('2026-07-01T21:30:00Z'), 'bg')).toBe(
      'чт, 2 юли, 00:30',
    )
  })
})
