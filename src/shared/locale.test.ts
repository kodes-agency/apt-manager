// The language choice shared by the guest pages and the check-in record: the browser's Accept-Language header and the
// language switch's override.
import { describe, expect, test } from 'vitest'
import { isLocale, pickLocale } from './locale'

describe('pickLocale', () => {
  test.each([
    ['bg', 'bg'],
    ['bg-BG', 'bg'],
    ['BG-bg,en;q=0.8', 'bg'],
    ['bg;q=0.9, en;q=0.8', 'bg'],
    ['en-US,en;q=0.9', 'en'],
    ['en-GB, bg;q=0.9', 'en'],
    ['de-DE, de;q=0.9, bg;q=0.8, en;q=0.7', 'bg'],
    ['de-DE, de;q=0.9', 'en'],
    ['ru, en;q=0.8, bg;q=0.5', 'en'],
    ['en;q=0.5, bg;q=0.6', 'bg'],
    ['*', 'en'],
  ] as const)('Accept-Language %j gives %s', (header, expected) => {
    expect(pickLocale(header)).toBe(expected)
  })

  test('equal weights keep the order the browser sent', () => {
    expect(pickLocale('bg;q=0.8, en;q=0.8')).toBe('bg')
    expect(pickLocale('en;q=0.8, bg;q=0.8')).toBe('en')
  })

  test('a language the guest turned off (q=0) is never picked', () => {
    expect(pickLocale('bg;q=0, de')).toBe('en')
  })

  test.each([undefined, null, '', ' ', ';;;', 'bg;q=oops', '12-34', 'bg;q=2'])(
    'a missing or broken header %j falls back to English',
    (header) => {
      expect(pickLocale(header)).toBe('en')
    },
  )

  test('an oversized header is read only up to its first 512 characters', () => {
    expect(pickLocale(`${'xx,'.repeat(300)}bg`)).toBe('en')
  })

  test('the language switch overrides the browser', () => {
    expect(pickLocale('en-US', 'bg')).toBe('bg')
    expect(pickLocale('bg', 'en')).toBe('en')
    expect(pickLocale('bg', ' BG ')).toBe('bg')
  })

  test('an override that is not a supported language is ignored', () => {
    expect(pickLocale('bg', 'de')).toBe('bg')
    expect(pickLocale('en', '')).toBe('en')
    expect(pickLocale('bg', null)).toBe('bg')
  })
})

describe('isLocale', () => {
  test('accepts only en and bg', () => {
    expect(isLocale('en')).toBe(true)
    expect(isLocale('bg')).toBe(true)
    expect(isLocale('BG')).toBe(false)
    expect(isLocale('de')).toBe(false)
    expect(isLocale(1)).toBe(false)
  })
})
