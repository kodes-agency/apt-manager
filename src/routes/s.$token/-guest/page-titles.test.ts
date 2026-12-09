import { describe, expect, test } from 'vitest'
import { catalogueProblems } from '#/ui'
import { PROPERTY_BRAND } from '#/shared/brand'
import { guestPageTitle, pageTitleMessages } from './page-titles'

describe('guest page titles', () => {
  test('the catalogue has every key in both languages', () => {
    expect(catalogueProblems(pageTitleMessages)).toEqual([])
  })

  test('name the page in the guest language, then the property', () => {
    expect(guestPageTitle('checkIn', { kind: 'ok', locale: 'en' })).toBe(
      `Online check-in · ${PROPERTY_BRAND}`,
    )
    expect(guestPageTitle('access', { kind: 'ok', locale: 'bg' })).toBe(
      `Достъп · ${PROPERTY_BRAND}`,
    )
  })

  test('a link that did not open shows the property alone', () => {
    expect(guestPageTitle('home', { kind: 'unavailable', locale: 'en' })).toBe(
      PROPERTY_BRAND,
    )
  })
})
