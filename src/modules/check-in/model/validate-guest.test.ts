import { describe, expect, test } from 'vitest'
import { REQUIRED_FIELDS } from './required-fields'
import type { RequiredFieldsTable } from './required-fields'
import { validateGuest } from './validate-guest'

const CONTEXT = { arrivalOn: '2027-03-10', today: '2027-03-01' }

const BULGARIAN = {
  firstName: 'Мария',
  middleName: 'Георгиева',
  lastName: 'Иванова',
  birthDate: '1985-08-01',
  sex: 'F',
  citizenship: 'BG',
  egn: '8508010137',
  documentType: 'ICA',
  documentNumber: 'AA0000000',
  documentCountry: 'BG',
  documentIssuedOn: '2024-07-01',
}
const GERMAN = {
  firstName: 'Anna',
  lastName: 'Schmidt',
  birthDate: '1990-05-20',
  sex: 'F',
  citizenship: 'DE',
  documentType: 'PAS',
  documentNumber: 'C01X00T47',
  documentCountry: 'DE',
  documentIssuedOn: '2022-01-10',
}
const AMERICAN = { ...GERMAN, citizenship: 'US', documentCountry: 'US' }
const UKRAINIAN = {
  ...GERMAN,
  citizenship: 'UA',
  documentCountry: 'UA',
  documentIssuedOn: undefined,
}
// A 12-year-old on 2027-03-10.
const CHILD = {
  firstName: 'Max',
  lastName: 'Schmidt',
  birthDate: '2015-01-02',
  sex: 'M',
  citizenship: 'DE',
}

const without = (value: object, ...keys: string[]) =>
  Object.fromEntries(
    Object.entries(value).filter(([key]) => !keys.includes(key)),
  )
const errorCodes = (input: unknown, context = CONTEXT) =>
  validateGuest(input, context).errors.map((e) => `${e.field}:${e.code}`)
const warningCodes = (input: unknown, context = CONTEXT) =>
  validateGuest(input, context).warnings.map((w) => `${w.field}:${w.code}`)

describe('validateGuest: complete guests pass', () => {
  test.each([
    ['Bulgarian', BULGARIAN],
    ['German', GERMAN],
    ['American', AMERICAN],
    ['Ukrainian without date of issue', UKRAINIAN],
    ['child without a document', CHILD],
  ])('%s', (_name, input) => {
    expect(validateGuest(input, CONTEXT)).toEqual({ errors: [], warnings: [] })
  })
})

describe('validateGuest: citizenship decides the rules', () => {
  test('without citizenship it asks for that and nothing group-specific', () => {
    expect(errorCodes(without(GERMAN, 'citizenship'))).toEqual([
      'citizenship:required',
    ])
  })

  test('an empty draft needs citizenship first', () => {
    expect(errorCodes({})).toEqual(['citizenship:required'])
  })

  test('structural problems are reported as they are, without running the group rules', () => {
    expect(errorCodes({ ...GERMAN, sex: 'X' })).toEqual(['sex:sex_invalid'])
    expect(errorCodes('nope')).toEqual(['identity:invalid'])
  })
})

describe('validateGuest: required fields', () => {
  test.each([
    'firstName',
    'lastName',
    'birthDate',
    'sex',
    'documentType',
    'documentNumber',
    'documentCountry',
    'documentIssuedOn',
  ])('a German adult must give %s', (field) => {
    expect(errorCodes(without(GERMAN, field))).toEqual([`${field}:required`])
  })

  test.each(['egn', 'documentIssuedOn'])(
    'a Bulgarian adult must give %s',
    (field) => {
      expect(errorCodes(without(BULGARIAN, field))).toEqual([
        `${field}:required`,
      ])
    },
  )

  test("a Bulgarian without a father's name is not blocked, only asked to check (owner question)", () => {
    const withoutFathersName = without(BULGARIAN, 'middleName')
    expect(errorCodes(withoutFathersName)).toEqual([])
    expect(warningCodes(withoutFathersName)).toEqual([
      'middleName:recommended_missing',
    ])
  })

  test('a document number that could run as a spreadsheet formula blocks the guest', () => {
    expect(
      errorCodes({ ...GERMAN, documentNumber: '=HYPERLINK("//x.io")' }),
    ).toEqual(['documentNumber:document_number_invalid'])
  })

  test('a Kosovo citizen can be saved, with the rules of the other group', () => {
    const kosovar = { ...UKRAINIAN, citizenship: 'XK', documentCountry: 'XK' }
    expect(validateGuest(kosovar, CONTEXT)).toEqual({
      errors: [],
      warnings: [],
    })
  })

  test('a Bulgarian child still needs the ЕГН but not a document', () => {
    const bulgarianChild = {
      firstName: 'Петър',
      middleName: 'Иванов',
      lastName: 'Иванов',
      birthDate: '2015-01-02',
      sex: 'M',
      citizenship: 'BG',
    }
    expect(errorCodes(bulgarianChild)).toEqual(['egn:required'])
    expect(errorCodes({ ...bulgarianChild, egn: '1541020000' })).toEqual([])
  })

  test('a child who has a document must give all of its identifying fields', () => {
    expect(errorCodes({ ...CHILD, documentType: 'PAS' })).toEqual([
      'documentNumber:required',
      'documentCountry:required',
    ])
  })

  test('a child with a complete document may still skip the date of issue', () => {
    expect(
      errorCodes({
        ...CHILD,
        documentType: 'PAS',
        documentNumber: 'X1',
        documentCountry: 'DE',
      }),
    ).toEqual([])
  })

  test('a minor with only a date of issue is asked for the rest of the document', () => {
    expect(errorCodes({ ...CHILD, documentIssuedOn: '2022-01-10' })).toEqual([
      'documentType:required',
      'documentNumber:required',
      'documentCountry:required',
    ])
  })

  test('the date of issue is optional for the other group, also for adults', () => {
    expect(errorCodes(UKRAINIAN)).toEqual([])
  })

  test('a document with no date of issue printed on it passes without one', () => {
    expect(errorCodes(without(GERMAN, 'documentIssuedOn'))).toEqual([
      'documentIssuedOn:required',
    ])
    expect(
      validateGuest(
        { ...without(GERMAN, 'documentIssuedOn'), issueDateNotPrinted: 'yes' },
        CONTEXT,
      ),
    ).toEqual({ errors: [], warnings: [] })
  })

  test('"no date printed" stands in for the date of issue only, not for the rest of the document', () => {
    expect(
      errorCodes({
        ...without(GERMAN, 'documentIssuedOn', 'documentNumber'),
        issueDateNotPrinted: 'yes',
      }),
    ).toEqual(['documentNumber:required'])
  })

  test('a middle name is not allowed outside the Bulgarian group, and neither is an ЕГН', () => {
    expect(errorCodes({ ...GERMAN, middleName: 'Maria' })).toEqual([
      'middleName:not_allowed',
    ])
    expect(errorCodes({ ...GERMAN, egn: '8508010137' })).toEqual([
      'egn:not_allowed',
    ])
  })
})

describe('validateGuest: minors are judged on the arrival day', () => {
  const eighteenOn = { ...CHILD, birthDate: '2009-03-10' }

  test('under 18 the day before the birthday: document may be skipped', () => {
    expect(
      errorCodes(eighteenOn, { ...CONTEXT, arrivalOn: '2027-03-09' }),
    ).toEqual([])
  })

  test('18 on the birthday: the document is required', () => {
    expect(
      errorCodes(eighteenOn, { ...CONTEXT, arrivalOn: '2027-03-10' }),
    ).toEqual([
      'documentType:required',
      'documentNumber:required',
      'documentCountry:required',
      'documentIssuedOn:required',
    ])
  })

  test('the arrival day of a guest added later is what counts, not the stay arrival or today', () => {
    expect(
      errorCodes(eighteenOn, { arrivalOn: '2027-03-12', today: '2027-03-11' }),
    ).toContain('documentType:required')
  })

  test('without a birth date the guest is treated as an adult, and the birth date is asked for', () => {
    expect(errorCodes(without(GERMAN, 'birthDate', 'documentType'))).toEqual([
      'birthDate:required',
      'documentType:required',
    ])
  })
})

describe('validateGuest: names', () => {
  test('Bulgarians must write Cyrillic, with hyphen, apostrophe and space allowed', () => {
    expect(
      errorCodes({
        ...BULGARIAN,
        firstName: 'Мария-Луиза',
        lastName: "Д'Артанян",
      }),
    ).toEqual([])
    expect(errorCodes({ ...BULGARIAN, firstName: 'Maria' })).toEqual([
      'firstName:name_not_cyrillic',
    ])
    expect(
      errorCodes({ ...BULGARIAN, middleName: 'Георгиева Ivanova' }),
    ).toEqual(['middleName:name_not_cyrillic'])
    expect(errorCodes({ ...BULGARIAN, lastName: 'Иванова1' })).toEqual([
      'lastName:name_not_cyrillic',
    ])
  })

  test('others must write Latin letters, so Cyrillic or Chinese characters are rejected', () => {
    expect(errorCodes({ ...GERMAN, firstName: 'Анна' })).toEqual([
      'firstName:name_not_latin',
    ])
    expect(errorCodes({ ...GERMAN, lastName: '王' })).toEqual([
      'lastName:name_not_latin',
    ])
  })

  test.each(['-', "'", '.', 'Anna-', '12', 'A@B', '😀'])(
    'rejects the odd name %j',
    (name) => {
      expect(errorCodes({ ...GERMAN, firstName: name })).toEqual([
        'firstName:name_not_latin',
      ])
    },
  )

  test('diacritics are accepted with a warning, because ЕСТИ may want the MRZ spelling (question 4)', () => {
    expect(errorCodes({ ...GERMAN, lastName: 'Müller' })).toEqual([])
    expect(warningCodes({ ...GERMAN, lastName: 'Müller' })).toEqual([
      'lastName:name_has_diacritics',
    ])
    expect(warningCodes({ ...GERMAN, lastName: "O'Brien-Smith Jr." })).toEqual(
      [],
    )
  })
})

describe('validateGuest: ЕГН', () => {
  test('must be exactly ten digits', () => {
    expect(errorCodes({ ...BULGARIAN, egn: '850801013' })).toEqual([
      'egn:egn_invalid',
    ])
    expect(errorCodes({ ...BULGARIAN, egn: '85080101377' })).toEqual([
      'egn:egn_invalid',
    ])
    expect(errorCodes({ ...BULGARIAN, egn: '85080101ab' })).toEqual([
      'egn:egn_invalid',
    ])
  })

  test('a failed checksum is a warning only', () => {
    const input = { ...BULGARIAN, egn: '8508010133' }
    expect(errorCodes(input)).toEqual([])
    expect(warningCodes(input)).toEqual(['egn:egn_checksum_mismatch'])
  })

  test('a different birth date or sex than the ЕГН encodes is a warning only', () => {
    expect(warningCodes({ ...BULGARIAN, birthDate: '1985-08-02' })).toEqual([
      'birthDate:egn_birth_date_mismatch',
    ])
    expect(warningCodes({ ...BULGARIAN, sex: 'M' })).toEqual([
      'sex:egn_sex_mismatch',
    ])
    expect(
      errorCodes({ ...BULGARIAN, birthDate: '1985-08-02', sex: 'M' }),
    ).toEqual([])
  })

  test('digits that are not a real date warn that the ЕГН cannot be read', () => {
    expect(warningCodes({ ...BULGARIAN, egn: '8513010137' })).toContain(
      'egn:egn_birth_date_unreadable',
    )
  })

  test('a malformed ЕГН gives no further warnings', () => {
    expect(warningCodes({ ...BULGARIAN, egn: '85' })).toEqual([])
  })
})

describe('validateGuest: dates', () => {
  test('birth date today is fine, tomorrow is not', () => {
    expect(errorCodes({ ...CHILD, birthDate: '2027-03-01' })).toEqual([])
    expect(errorCodes({ ...CHILD, birthDate: '2027-03-02' })).toEqual([
      'birthDate:birth_date_in_future',
    ])
  })

  test('date of issue today is fine, tomorrow is not', () => {
    expect(errorCodes({ ...GERMAN, documentIssuedOn: '2027-03-01' })).toEqual(
      [],
    )
    expect(errorCodes({ ...GERMAN, documentIssuedOn: '2027-03-02' })).toEqual([
      'documentIssuedOn:issued_on_in_future',
    ])
  })

  test('date of issue may not be before birth, but issue on the birth day is allowed', () => {
    expect(errorCodes({ ...GERMAN, documentIssuedOn: '1990-05-19' })).toEqual([
      'documentIssuedOn:issued_before_birth',
    ])
    expect(errorCodes({ ...GERMAN, documentIssuedOn: '1990-05-20' })).toEqual(
      [],
    )
  })

  test('a very old birth date is a warning, not an error', () => {
    const input = {
      ...GERMAN,
      birthDate: '1885-05-20',
      documentIssuedOn: '1990-01-01',
    }
    expect(errorCodes(input)).toEqual([])
    expect(warningCodes(input)).toEqual(['birthDate:birth_date_implausible'])
  })

  test('rejects calendar nonsense in the context itself', () => {
    expect(() =>
      validateGuest(GERMAN, { arrivalOn: '2027-02-30', today: '2027-03-01' }),
    ).toThrow()
  })
})

describe('validateGuest: the table is the configuration', () => {
  test('ЕСТИ answering that Bulgarians may write Latin is one change in the table', () => {
    const latinForBulgarians: RequiredFieldsTable = {
      ...REQUIRED_FIELDS,
      bg: { ...REQUIRED_FIELDS.bg, nameScript: 'latin' },
    }
    const input = {
      ...BULGARIAN,
      firstName: 'Maria',
      middleName: 'Georgieva',
      lastName: 'Ivanova',
    }
    expect(errorCodes(input)).toHaveLength(3)
    expect(
      validateGuest(input, { ...CONTEXT, rules: latinForBulgarians }).errors,
    ).toEqual([])
  })

  test('a field set to optional is no longer required but is still format-checked', () => {
    const noIssueDate: RequiredFieldsTable = {
      ...REQUIRED_FIELDS,
      eea_ch: {
        ...REQUIRED_FIELDS.eea_ch,
        fields: {
          ...REQUIRED_FIELDS.eea_ch.fields,
          documentIssuedOn: 'optional',
        },
      },
    }
    const rules = { ...CONTEXT, rules: noIssueDate }
    expect(
      validateGuest(without(GERMAN, 'documentIssuedOn'), rules).errors,
    ).toEqual([])
    expect(
      validateGuest({ ...GERMAN, documentIssuedOn: '2030-01-01' }, rules)
        .errors,
    ).toHaveLength(1)
  })
})

describe('validateGuest: performance', () => {
  test('validates 10,000 guests quickly', () => {
    const start = performance.now()
    for (let i = 0; i < 10_000; i += 1) validateGuest(BULGARIAN, CONTEXT)
    expect(performance.now() - start).toBeLessThan(2000)
  })
})
