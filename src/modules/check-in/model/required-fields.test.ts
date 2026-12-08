import { describe, expect, test } from 'vitest'
import { REQUIRED_FIELDS } from './required-fields'

describe('REQUIRED_FIELDS', () => {
  test('covers the four citizenship groups', () => {
    expect(Object.keys(REQUIRED_FIELDS).sort()).toEqual([
      'bg',
      'eea_ch',
      'oecd',
      'other',
    ])
  })

  test('Bulgarians write Cyrillic, everyone else Latin', () => {
    expect(REQUIRED_FIELDS.bg.nameScript).toBe('cyrillic')
    for (const group of ['eea_ch', 'oecd', 'other'] as const) {
      expect(REQUIRED_FIELDS[group].nameScript).toBe('latin')
    }
  })

  test("only Bulgarians are asked for a father's name and an ЕГН; the father's name may be left empty with a warning", () => {
    expect(REQUIRED_FIELDS.bg.fields.middleName).toBe('recommended')
    expect(REQUIRED_FIELDS.bg.fields.egn).toBe('required')
    for (const group of ['eea_ch', 'oecd', 'other'] as const) {
      expect(REQUIRED_FIELDS[group].fields.middleName).toBe('not_asked')
      expect(REQUIRED_FIELDS[group].fields.egn).toBe('not_asked')
    }
  })

  test('the date of issue is required (for adults) in bg, eea_ch and oecd, and optional for other (decision 83)', () => {
    expect(REQUIRED_FIELDS.bg.fields.documentIssuedOn).toBe(
      'required_for_adults',
    )
    expect(REQUIRED_FIELDS.eea_ch.fields.documentIssuedOn).toBe(
      'required_for_adults',
    )
    expect(REQUIRED_FIELDS.oecd.fields.documentIssuedOn).toBe(
      'required_for_adults',
    )
    expect(REQUIRED_FIELDS.other.fields.documentIssuedOn).toBe('optional')
  })

  test('the document itself is optional under 18 in every group', () => {
    for (const group of Object.values(REQUIRED_FIELDS)) {
      expect(group.fields.documentType).toBe('required_for_adults')
      expect(group.fields.documentNumber).toBe('required_for_adults')
      expect(group.fields.documentCountry).toBe('required_for_adults')
    }
  })

  test('names, birth date and sex are required of everyone', () => {
    for (const group of Object.values(REQUIRED_FIELDS)) {
      for (const field of [
        'firstName',
        'lastName',
        'birthDate',
        'sex',
      ] as const) {
        expect(group.fields[field]).toBe('required')
      }
    }
  })
})
