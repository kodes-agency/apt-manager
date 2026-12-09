import { describe, expect, test } from 'vitest'
import { translator } from '#/ui'
import { checkInMessages } from './messages'
import { periodOf } from './privacy-periods'

const words = (days: number, locale: 'en' | 'bg') => {
  const t = translator(checkInMessages, locale)
  const period = periodOf(days)
  return t(period.key, { count: period.count })
}

describe('periodOf', () => {
  test('two calendar years read "2 years", across a 29 February and the purge night, and not one day more', () => {
    for (const days of [730, 731, 732]) {
      expect(periodOf(days)).toEqual({ key: 'periodYears', count: 2 })
    }
    expect(periodOf(733)).toEqual({ key: 'periodDays', count: 733 })
    expect(periodOf(729)).toEqual({ key: 'periodDays', count: 729 })
  })

  test('one year, and longer periods with their leap days', () => {
    expect(periodOf(366)).toEqual({ key: 'periodYear', count: 1 })
    expect(periodOf(5 * 365 + 3)).toEqual({ key: 'periodYears', count: 5 })
    expect(periodOf(5 * 365 + 4)).toEqual({
      key: 'periodDays',
      count: 5 * 365 + 4,
    })
  })

  test('whole months, otherwise days', () => {
    expect(periodOf(90)).toEqual({ key: 'periodMonths', count: 3 })
    expect(periodOf(31)).toEqual({ key: 'periodMonth', count: 1 })
    expect(periodOf(45)).toEqual({ key: 'periodDays', count: 45 })
    expect(periodOf(14)).toEqual({ key: 'periodDays', count: 14 })
    expect(periodOf(1)).toEqual({ key: 'periodDay', count: 1 })
  })
})

describe('the retention words in both languages', () => {
  test('the defaults', () => {
    expect(words(732, 'en')).toBe('2 years')
    expect(words(732, 'bg')).toBe('2 години')
    expect(words(90, 'en')).toBe('3 months')
    expect(words(90, 'bg')).toBe('3 месеца')
  })

  test('the singular forms and plain days', () => {
    expect(words(365, 'en')).toBe('1 year')
    expect(words(365, 'bg')).toBe('1 година')
    expect(words(30, 'bg')).toBe('1 месец')
    expect(words(1, 'en')).toBe('1 day')
    expect(words(1, 'bg')).toBe('1 ден')
    expect(words(45, 'en')).toBe('45 days')
    expect(words(45, 'bg')).toBe('45 дни')
  })

  test('a full line of the notice', () => {
    const t = translator(checkInMessages, 'en')
    expect(t('privacyAfterCheckOut', { period: words(732, 'en') })).toBe(
      '2 years after check-out',
    )
    expect(
      translator(checkInMessages, 'bg')('privacyAfterCheckOut', {
        period: words(90, 'bg'),
      }),
    ).toBe('3 месеца след напускането')
  })
})
