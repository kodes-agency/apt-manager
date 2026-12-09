import { describe, expect, test } from 'vitest'
import { languageHref } from './language-href'

describe('languageHref', () => {
  test('sets the language on a page with no other search', () => {
    expect(languageHref('', 'bg')).toBe('?lang=bg')
  })

  test('replaces the language and keeps the rest (the check-in step)', () => {
    expect(languageHref('?lang=en&step=rules', 'bg')).toBe(
      '?lang=bg&step=rules',
    )
    expect(languageHref('?step=rules', 'en')).toBe('?step=rules&lang=en')
  })
})
