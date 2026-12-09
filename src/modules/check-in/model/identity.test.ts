import { describe, expect, test } from 'vitest'
import { parseIdentity } from './identity'

const parsed = (raw: unknown) => {
  const result = parseIdentity(raw)
  if (!result.ok)
    throw new Error(`expected ok, got ${JSON.stringify(result.error)}`)
  return result.value
}

const errorsOf = (raw: unknown) => {
  const result = parseIdentity(raw)
  if (result.ok) throw new Error('expected errors')
  return result.error
}

describe('parseIdentity', () => {
  test('accepts a full identity and trims the text fields', () => {
    expect(
      parsed({
        firstName: ' Anna ',
        middleName: undefined,
        lastName: 'Schmidt',
        birthDate: '1990-05-20',
        sex: 'F',
        citizenship: 'DE',
        documentType: 'PAS',
        documentNumber: ' C01X00T47 ',
        documentCountry: 'DE',
        documentIssuedOn: '2022-01-10',
      }),
    ).toEqual({
      firstName: 'Anna',
      lastName: 'Schmidt',
      birthDate: '1990-05-20',
      sex: 'F',
      citizenship: 'DE',
      documentType: 'PAS',
      documentNumber: 'C01X00T47',
      documentCountry: 'DE',
      documentIssuedOn: '2022-01-10',
    })
  })

  test('accepts an empty object (a draft guest that has just been added)', () => {
    expect(parsed({})).toEqual({})
  })

  test('treats blank strings as not entered', () => {
    expect(parsed({ firstName: '   ', egn: '', documentIssuedOn: '' })).toEqual(
      {},
    )
  })

  test('keeps "no date of issue printed" while no date is given, and drops it beside a date', () => {
    expect(parsed({ issueDateNotPrinted: 'yes' })).toEqual({
      issueDateNotPrinted: 'yes',
    })
    expect(parsed({ issueDateNotPrinted: '' })).toEqual({})
    // The date the guest typed is the answer; nothing is made up in its place either way.
    expect(
      parsed({ issueDateNotPrinted: 'yes', documentIssuedOn: '2022-01-10' }),
    ).toEqual({ documentIssuedOn: '2022-01-10' })
  })

  test('"no date printed" takes only yes', () => {
    expect(parseIdentity({ issueDateNotPrinted: 'no' })).toEqual({
      ok: false,
      error: [{ field: 'identity', code: 'invalid' }],
    })
  })

  test('drops fields that are not part of the identity', () => {
    expect(parsed({ firstName: 'Anna', email: 'a@b.c', phone: '1' })).toEqual({
      firstName: 'Anna',
    })
  })

  test('allows a half-typed ЕГН in a draft (the 10-digit rule is checked when the guest is confirmed)', () => {
    expect(parsed({ egn: '85080' })).toEqual({ egn: '85080' })
  })

  test.each([
    [{ egn: '85a8' }, 'egn', 'egn_invalid'],
    [{ egn: '12345678901' }, 'egn', 'egn_invalid'],
    [{ sex: 'X' }, 'sex', 'sex_invalid'],
    [{ sex: 'm' }, 'sex', 'sex_invalid'],
    [{ documentType: 'ID' }, 'documentType', 'document_type_invalid'],
    [
      { documentNumber: 'A'.repeat(21) },
      'documentNumber',
      'document_number_too_long',
    ],
    [{ firstName: 'A'.repeat(151) }, 'firstName', 'name_too_long'],
    [{ middleName: 'A'.repeat(151) }, 'middleName', 'name_too_long'],
    [{ lastName: 'A'.repeat(151) }, 'lastName', 'name_too_long'],
    [{ birthDate: '1990-02-30' }, 'birthDate', 'date_invalid'],
    [{ birthDate: '20.05.1990' }, 'birthDate', 'date_invalid'],
    [{ documentIssuedOn: '2022-13-01' }, 'documentIssuedOn', 'date_invalid'],
    [{ citizenship: 'BGR' }, 'citizenship', 'country_invalid'],
    [{ citizenship: 'bg' }, 'citizenship', 'country_invalid'],
    [{ documentCountry: 'XX' }, 'documentCountry', 'country_invalid'],
    [{ firstName: 42 }, 'firstName', 'invalid'],
  ])('rejects %j with a code for %s', (raw, field, code) => {
    expect(errorsOf(raw)).toContainEqual({ field, code })
  })

  test('accepts a document number of exactly 20 characters and a name of exactly 150', () => {
    expect(
      parsed({ documentNumber: 'A'.repeat(20), firstName: 'B'.repeat(150) }),
    ).toEqual({
      documentNumber: 'A'.repeat(20),
      firstName: 'B'.repeat(150),
    })
  })

  test.each([
    ["=cmd|'/C calc'!A0"],
    ['=HYPERLINK("//x.io")'],
    ['+359888'],
    ['@SUM(A1)'],
    ['AB-123456'],
    ['C01X00T47;'],
    ['ПАСПОРТ1'],
  ])(
    'rejects the document number %j: ICAO numbers are A-Z and 0-9 only, so no spreadsheet formula gets in',
    (documentNumber) => {
      expect(errorsOf({ documentNumber })).toEqual([
        { field: 'documentNumber', code: 'document_number_invalid' },
      ])
    },
  )

  test('upper-cases the document number and drops spaces, as the form shows it', () => {
    expect(parsed({ documentNumber: ' ab 12 cd3 ' })).toEqual({
      documentNumber: 'AB12CD3',
    })
  })

  test('a document number over 20 characters is only "too long", not also "invalid"', () => {
    expect(errorsOf({ documentNumber: 'A'.repeat(21) })).toEqual([
      { field: 'documentNumber', code: 'document_number_too_long' },
    ])
  })

  test('accepts Kosovo (XK) as citizenship and issuing country', () => {
    expect(parsed({ citizenship: 'XK', documentCountry: 'XK' })).toEqual({
      citizenship: 'XK',
      documentCountry: 'XK',
    })
  })

  test.each([null, undefined, 'text', 5, []])(
    'rejects the non-object %j',
    (raw) => {
      expect(errorsOf(raw)).toEqual([{ field: 'identity', code: 'invalid' }])
    },
  )

  test('reports every bad field, not just the first', () => {
    expect(errorsOf({ sex: 'X', birthDate: 'nope' })).toHaveLength(2)
  })

  test('copes with special characters: emoji, quotes and SQL fragments are plain text here', () => {
    expect(
      parsed({ firstName: "Robert'); DROP TABLE guest;--" }).firstName,
    ).toBe("Robert'); DROP TABLE guest;--")
    expect(parsed({ firstName: '😀' }).firstName).toBe('😀')
  })
})
