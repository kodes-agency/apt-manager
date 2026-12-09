import { describe, expect, test } from 'vitest'
import {
  catalogueProblems,
  defineCatalogue,
  interpolate,
  translator,
} from './i18n'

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
