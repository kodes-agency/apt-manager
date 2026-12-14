import { describe, expect, test } from 'vitest'
import {
  askOf,
  cardWith,
  displayName,
  documentStarted,
  effectiveArrival,
  firstCodeByField,
  groupOfCountry,
  identityPayload,
  isBlank,
  isMinorOnArrival,
  ownDates,
  shownIssues,
} from './form-model'
import type { PayloadRules, Rules } from './form-model'

// The shape of the server's table, for the cases the page reads.
const fields = {
  firstName: 'required',
  middleName: 'not_asked',
  lastName: 'required',
  birthDate: 'required',
  sex: 'required',
  egn: 'not_asked',
  documentType: 'required_for_adults',
  documentNumber: 'required_for_adults',
  documentCountry: 'required_for_adults',
  documentIssuedOn: 'required_for_adults',
} as const
const rules: Rules = {
  bg: {
    nameScript: 'cyrillic',
    fields: { ...fields, middleName: 'recommended', egn: 'required' },
  },
  eea_ch: { nameScript: 'latin', fields },
  oecd: { nameScript: 'latin', fields },
  other: {
    nameScript: 'latin',
    fields: { ...fields, documentIssuedOn: 'optional' },
  },
}
const adult = { isMinor: false, documentStarted: false }
const asked = {
  rules,
  countries: [
    { code: 'BG', group: 'bg' },
    { code: 'DE', group: 'eea_ch' },
    { code: 'GB', group: 'oecd' },
  ],
} as const satisfies PayloadRules

describe('askOf', () => {
  test('hides what the group is not asked', () => {
    expect(askOf(rules, 'eea_ch', 'egn', adult)).toBe('hidden')
    expect(askOf(rules, 'eea_ch', 'middleName', adult)).toBe('hidden')
  })

  test('asks Bulgarians for the ЕГН and recommends the father name', () => {
    expect(askOf(rules, 'bg', 'egn', adult)).toBe('required')
    expect(askOf(rules, 'bg', 'middleName', adult)).toBe('recommended')
  })

  test('the date of issue is optional for the group other', () => {
    expect(askOf(rules, 'other', 'documentIssuedOn', adult)).toBe('optional')
    expect(askOf(rules, 'oecd', 'documentIssuedOn', adult)).toBe('required')
  })

  test('documents are optional for a minor until one document field is given', () => {
    const minor = { isMinor: true, documentStarted: false }
    expect(askOf(rules, 'eea_ch', 'documentNumber', minor)).toBe('optional')
    const started = { isMinor: true, documentStarted: true }
    expect(askOf(rules, 'eea_ch', 'documentNumber', started)).toBe('required')
    expect(askOf(rules, 'eea_ch', 'documentIssuedOn', started)).toBe('optional')
  })
})

describe('isMinorOnArrival', () => {
  test('counts the age on the arrival day', () => {
    expect(isMinorOnArrival('2009-01-11', '2027-01-10')).toBe(true)
    expect(isMinorOnArrival('2009-01-10', '2027-01-10')).toBe(false)
  })

  test('is false for a missing or unreal date', () => {
    expect(isMinorOnArrival('', '2027-01-10')).toBe(false)
    expect(isMinorOnArrival('2020-02-31', '2027-01-10')).toBe(false)
  })
})

describe('the card', () => {
  test('sends given fields only, trimmed, and none of the own dates', () => {
    const card = cardWith({
      citizenship: 'DE',
      firstName: '  Test ',
      lastName: '',
      arrivalOn: '2027-01-11',
    })
    expect(identityPayload(card, asked)).toEqual({
      citizenship: 'DE',
      firstName: 'Test',
    })
  })

  test('leaves out fields the guest citizenship group is not asked, so a hidden field never blocks saving', () => {
    const card = cardWith({
      citizenship: 'GB',
      firstName: 'John',
      middleName: 'ГЕОРГИЕВА',
      egn: '9508011238',
      documentIssuedOn: '2024-06-17',
    })
    expect(identityPayload(card, asked)).toEqual({
      citizenship: 'GB',
      firstName: 'John',
      documentIssuedOn: '2024-06-17',
    })
    const bulgarian = { ...card, citizenship: 'BG' }
    expect(identityPayload(bulgarian, asked)).toMatchObject({
      middleName: 'ГЕОРГИЕВА',
      egn: '9508011238',
    })
  })

  test('sends "no date of issue printed" only in place of a date that is asked', () => {
    const card = cardWith({ citizenship: 'DE', issueDateNotPrinted: 'yes' })
    expect(identityPayload(card, asked)).toEqual({
      citizenship: 'DE',
      issueDateNotPrinted: 'yes',
    })
    const dated = { ...card, documentIssuedOn: '2024-06-17' }
    expect(identityPayload(dated, asked)).toEqual({
      citizenship: 'DE',
      documentIssuedOn: '2024-06-17',
    })
  })

  test('sends every given field while the citizenship is not known yet', () => {
    const card = cardWith({ citizenship: '', egn: '9508011238' })
    expect(identityPayload(card, asked)).toEqual({ egn: '9508011238' })
  })

  test('is blank until something is typed', () => {
    expect(isBlank(cardWith({}))).toBe(true)
    expect(isBlank(cardWith({ firstName: ' ' }))).toBe(true)
    expect(isBlank(cardWith({ firstName: 'A' }))).toBe(false)
  })

  test('own dates are null when empty', () => {
    expect(ownDates(cardWith({ arrivalOn: '2027-01-11' }))).toEqual({
      arrivalOn: '2027-01-11',
      departureOn: null,
    })
  })

  test('the arrival day is the guest own one when valid, else the stay one', () => {
    expect(
      effectiveArrival('2027-01-10', cardWith({ arrivalOn: '2027-01-11' })),
    ).toBe('2027-01-11')
    expect(effectiveArrival('2027-01-10', cardWith({ arrivalOn: 'x' }))).toBe(
      '2027-01-10',
    )
  })

  test('knows when a document is started', () => {
    expect(documentStarted(cardWith({ documentNumber: 'X1' }))).toBe(true)
    expect(documentStarted(cardWith({ firstName: 'A' }))).toBe(false)
  })
})

describe('issues', () => {
  const issues = [
    { field: 'lastName', code: 'required' },
    { field: 'egn', code: 'egn_checksum_mismatch' },
    { field: 'egn', code: 'egn_invalid' },
  ]

  test('while typing only touched fields show, and required waits', () => {
    expect(shownIssues(issues, new Set(['lastName', 'egn']), false)).toEqual([
      { field: 'egn', code: 'egn_checksum_mismatch' },
      { field: 'egn', code: 'egn_invalid' },
    ])
  })

  test('after Save guest everything shows', () => {
    expect(shownIssues(issues, new Set(), true)).toEqual(issues)
  })

  test('one code per field, the first', () => {
    expect([...firstCodeByField(issues)]).toEqual([
      ['lastName', 'required'],
      ['egn', 'egn_checksum_mismatch'],
    ])
  })
})

test('finds the group of a country', () => {
  const countries = [{ code: 'BG', group: 'bg' as const }]
  expect(groupOfCountry(countries, 'BG')).toBe('bg')
  expect(groupOfCountry(countries, 'ZZ')).toBeNull()
})

describe('displayName', () => {
  test('joins the names given', () => {
    expect(
      displayName({ firstName: 'A', middleName: null, lastName: 'B' }),
    ).toBe('A B')
  })
  test('is null without names', () => {
    expect(displayName(null)).toBeNull()
    expect(
      displayName({ firstName: null, middleName: null, lastName: null }),
    ).toBeNull()
  })
})
