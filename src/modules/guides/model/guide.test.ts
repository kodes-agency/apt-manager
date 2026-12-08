// A guide's own fields as the owner saves them, and its address (slug) made from the English title.
import { describe, expect, test } from 'vitest'
import { newId } from '#/shared/ids'
import {
  SLUG_PATTERN,
  parseGuideInput,
  slugFromTitle,
  uniqueSlug,
} from './guide'

const valid = {
  title: { en: 'Wi-Fi and TV', bg: 'Wi-Fi и телевизор' },
  category: 'apartment',
  apartmentId: null,
  visibility: 'after_check_in',
  sortOrder: 10,
}

describe('parseGuideInput', () => {
  test('accepts a shared guide and trims the titles', () => {
    const parsed = parseGuideInput({
      ...valid,
      title: { en: '  Wi-Fi and TV ', bg: '' },
    })
    expect(parsed).toEqual({
      ok: true,
      value: { ...valid, title: { en: 'Wi-Fi and TV', bg: '' } },
    })
  })

  test('accepts an apartment guide', () => {
    const apartmentId = newId()
    const parsed = parseGuideInput({ ...valid, apartmentId })
    expect(parsed.ok && parsed.value.apartmentId).toBe(apartmentId)
  })

  test('the English title is required (the address is made from it)', () => {
    expect(
      parseGuideInput({ ...valid, title: { en: ' ', bg: 'Само' } }),
    ).toEqual({
      ok: false,
      error: [{ field: 'title', message: 'Write the English title.' }],
    })
  })

  test.each([
    ['an unknown category', { category: 'kitchen' }],
    ['an unknown visibility', { visibility: 'always' }],
    ['an apartment that is not a row id', { apartmentId: 'A10' }],
    ['a negative order', { sortOrder: -1 }],
    ['an order with a fraction', { sortOrder: 1.5 }],
    ['an extra key', { status: 'published' }],
    ['a long title', { title: { en: 'x'.repeat(121), bg: '' } }],
  ])('refuses %s', (_label, change) => {
    expect(parseGuideInput({ ...valid, ...change }).ok).toBe(false)
  })
})

describe('slugFromTitle', () => {
  test.each([
    ['Wi-Fi and TV', 'wi-fi-and-tv'],
    ['  Getting   here!  ', 'getting-here'],
    ['Café & Crème brûlée', 'cafe-creme-brulee'],
    ['Как да стигнете', 'guide'],
    ['---', 'guide'],
    ['A'.repeat(100), 'a'.repeat(60)],
  ])('%j becomes %j', (title, slug) => {
    expect(slugFromTitle(title)).toBe(slug)
    expect(slug).toMatch(SLUG_PATTERN)
  })

  test('a cut never ends on a dash', () => {
    const slug = slugFromTitle(`${'word '.repeat(11)}x`)
    expect(slug).toMatch(SLUG_PATTERN)
    expect(slug.length).toBeLessThanOrEqual(60)
  })
})

describe('uniqueSlug', () => {
  test('keeps a free slug, numbers a taken one', () => {
    expect(uniqueSlug('wifi', new Set())).toBe('wifi')
    expect(uniqueSlug('wifi', new Set(['wifi']))).toBe('wifi-2')
    expect(uniqueSlug('wifi', new Set(['wifi', 'wifi-2']))).toBe('wifi-3')
  })
})
