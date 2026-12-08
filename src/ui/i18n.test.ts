import { describe, expect, test } from 'vitest'
import {
  catalogueProblems,
  defineCatalogue,
  interpolate,
  isLocale,
  pickLocale,
  translator,
} from './i18n'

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

const messages = defineCatalogue({
  en: { title: 'Your stay', nights: '{count} nights in {place}' },
  bg: { title: 'Вашият престой', nights: '{count} нощувки в {place}' },
})

describe('translator', () => {
  test('returns the message in the chosen language', () => {
    expect(translator(messages, 'en')('title')).toBe('Your stay')
    expect(translator(messages, 'bg')('title')).toBe('Вашият престой')
  })

  test('fills in placeholders', () => {
    const t = translator(messages, 'bg')
    expect(t('nights', { count: 3, place: 'София' })).toBe('3 нощувки в София')
  })

  test('keys and params are type-checked', () => {
    const t = translator(messages, 'en')
    // @ts-expect-error: not a key of the catalogue
    expect(t('missing')).toBe('missing')
    // @ts-expect-error: `nights` needs its params
    expect(t('nights')).toBe('{count} nights in {place}')
    // @ts-expect-error: `title` has no params
    expect(t('title', { count: 1 })).toBe('Your stay')
  })

  test('Bulgarian must have every English key', () => {
    defineCatalogue({
      en: { a: 'A', b: 'B' },
      // @ts-expect-error: `b` is missing in Bulgarian
      bg: { a: 'А' },
    })
  })
})

describe('interpolate', () => {
  test('leaves unknown placeholders as they are and never reads inherited keys', () => {
    expect(interpolate('{a} and {b}', { a: 1 })).toBe('1 and {b}')
    expect(interpolate('{toString}', {})).toBe('{toString}')
  })

  test('without params returns the text unchanged', () => {
    expect(interpolate('{a}')).toBe('{a}')
  })
})

describe('catalogueProblems', () => {
  test('a good catalogue has none', () => {
    expect(catalogueProblems(messages)).toEqual([])
  })

  test('finds empty messages and placeholders that differ', () => {
    const broken = defineCatalogue({
      en: { empty: '', mismatch: 'Hello {name}' },
      bg: { empty: 'Празно', mismatch: 'Здравейте {nme}' },
    })
    expect(catalogueProblems(broken)).toEqual([
      'empty: missing in en',
      'mismatch: placeholders differ between en and bg',
    ])
  })
})
