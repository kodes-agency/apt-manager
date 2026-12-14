import { describe, expect, test } from 'vitest'
import { formatCardDate, partOfField } from './card-parts'

describe('partOfField', () => {
  test.each([
    'citizenship',
    'firstName',
    'middleName',
    'lastName',
    'birthDate',
    'sex',
    'egn',
  ])('puts %s on the "about" screen', (field) => {
    expect(partOfField(field)).toBe('about')
  })

  test.each([
    'documentType',
    'documentNumber',
    'documentCountry',
    'documentIssuedOn',
    'arrivalOn',
    'departureOn',
  ])('puts %s on the "document" screen', (field) => {
    expect(partOfField(field)).toBe('document')
  })

  test('sends a field it does not know to the first screen', () => {
    expect(partOfField('guest')).toBe('about')
  })
})

describe('formatCardDate', () => {
  test('shows an ISO day as day.month.year', () => {
    expect(formatCardDate('1990-05-17')).toBe('17.05.1990')
  })

  test('returns an empty string for an empty value', () => {
    expect(formatCardDate('')).toBe('')
  })

  test('leaves a value that is not an ISO day as it is', () => {
    expect(formatCardDate('17/05/1990')).toBe('17/05/1990')
  })
})
