import { describe, expect, test } from 'vitest'
import { suggestCheckIn } from './suggestions'
import {
  BG_ID_2024,
  BG_PASSPORT,
  DE_PASSPORT,
  egn,
  parsedMrz,
} from './test-fixtures.test-support'

const TODAY = '2026-11-22'
const suggest = (mrz = parsedMrz()) => suggestCheckIn(mrz, { today: TODAY })

describe('Bulgarian ID card', () => {
  test('maps to ICA, BG, ЕГН from the optional data, Cyrillic names required', () => {
    const s = suggest(BG_ID_2024)
    expect(s).toMatchObject({
      documentType: 'ICA',
      documentCountry: 'BG',
      documentNumber: 'AA0000000',
      egn: '9508010133',
      birthDate: '1995-08-01',
      sex: 'F',
      citizenship: 'BG',
      citizenshipGroup: 'bg',
      issueDateRequired: true,
      needsCyrillicNames: true,
      latinFirstName: 'SLAVINA',
      latinMiddleName: 'GEORGIEVA',
      latinLastName: 'IVANOVA',
      firstName: '',
      lastName: '',
    })
    // The ministry's specimen ЕГН is made up and fails its checksum: that is flagged, nothing else is.
    expect(s.warnings).toEqual(['egnChecksum'])
  })
  test('born in the 2000s: century from the ЕГН (month + 40)', () => {
    const s = suggest(
      parsedMrz({
        format: 'TD1',
        fields: {
          ...BG_ID_2024.fields,
          birthDate: '050315',
          optional2: egn(2005, 3, 15),
        },
      }),
    )
    expect(s.birthDate).toBe('2005-03-15')
    expect(s.egnChecksumOk).toBe(true)
  })
  test('an ЕГН that fails its checksum is flagged, not used for the century', () => {
    const good = egn(1985, 8, 1)
    const bad = good.slice(0, 9) + String((Number(good[9]) + 1) % 10)
    const s = suggest(
      parsedMrz({
        format: 'TD1',
        fields: { ...BG_ID_2024.fields, birthDate: '850801', optional2: bad },
      }),
    )
    expect(s.birthDate).toBe('1985-08-01')
    expect(s.egnChecksumOk).toBe(false)
    expect(s.warnings).toContain('egnChecksum')
  })
  test('no readable ЕГН asks the guest to type it', () => {
    const s = suggest(
      parsedMrz({
        format: 'TD1',
        fields: { ...BG_ID_2024.fields, optional2: '' },
      }),
    )
    expect(s.egn).toBe('')
    expect(s.egnChecksumOk).toBeNull()
    expect(s.warnings).toContain('egnMissing')
  })
  test('a placeholder ЕГН (zeros, or a filler inside) is not an ЕГН', () => {
    for (const optional2 of ['0000000000', '95080<0133']) {
      expect(
        suggest(
          parsedMrz({
            format: 'TD1',
            fields: { ...BG_ID_2024.fields, optional2 },
          }),
        ).egn,
      ).toBe('')
    }
  })
})

describe('Bulgarian passport', () => {
  test('maps to PAS with the personal number as ЕГН', () => {
    const s = suggest(BG_PASSPORT)
    expect(s).toMatchObject({
      documentType: 'PAS',
      egn: '8508010133',
      birthDate: '1985-08-01',
      foreignPersonalNumber: '',
    })
  })
})

describe('foreigners', () => {
  test('German passport: Latin names prefilled, no ЕГН, D becomes DE', () => {
    const s = suggest(DE_PASSPORT)
    expect(s).toMatchObject({
      documentCountry: 'DE',
      citizenship: 'DE',
      nationalityCode: 'D',
      egn: '',
      needsCyrillicNames: false,
      firstName: 'ERIKA',
      lastName: 'MUSTERMANN',
      birthDate: '1964-08-12',
      citizenshipGroup: 'eea_ch',
    })
  })
  test('a TD3 personal number with a valid check digit is returned separately, never as the ЕГН', () => {
    const s = suggest(
      parsedMrz({
        fields: {
          issuingState: 'NLD',
          nationality: 'NLD',
          personalNumber: 'AB1234567',
        },
        personalNumberCheckOk: true,
      }),
    )
    expect(s.foreignPersonalNumber).toBe('AB1234567')
    expect(s.egn).toBe('')
  })
  test('a TD3 personal number with a wrong check digit, or a placeholder, is not returned', () => {
    const nl = { issuingState: 'NLD', nationality: 'NLD' }
    expect(
      suggest(
        parsedMrz({
          fields: { ...nl, personalNumber: 'AB1234567' },
          personalNumberCheckOk: false,
        }),
      ).foreignPersonalNumber,
    ).toBe('')
    expect(
      suggest(
        parsedMrz({
          fields: { ...nl, personalNumber: '0000' },
          personalNumberCheckOk: true,
        }),
      ).foreignPersonalNumber,
    ).toBe('')
  })
  test('a foreign TD1 never yields a personal number from its optional data', () => {
    const s = suggest(
      parsedMrz({
        format: 'TD1',
        fields: {
          documentCode: 'ID',
          issuingState: 'NLD',
          nationality: 'NLD',
          optional2: '1234567890',
        },
      }),
    )
    expect(s.foreignPersonalNumber).toBe('')
    expect(s.egn).toBe('')
  })
})

describe('document type', () => {
  test('P is a passport; I, A and C are ID cards; anything else asks for another document', () => {
    expect(
      suggest(parsedMrz({ fields: { documentCode: 'P' } })).documentType,
    ).toBe('PAS')
    expect(
      suggest(parsedMrz({ fields: { documentCode: 'PD' } })).documentType,
    ).toBe('PAS')
    for (const code of ['ID', 'I', 'AC', 'C'])
      expect(
        suggest(parsedMrz({ fields: { documentCode: code } })).documentType,
        code,
      ).toBe('ICA')
    const other = suggest(parsedMrz({ fields: { documentCode: 'V' } }))
    expect(other.documentType).toBe('')
    expect(other.warnings).toContain('notPassportOrCard')
  })
  test('a residence permit maps to ICA but is flagged for review', () => {
    const s = suggest(
      parsedMrz({
        format: 'TD1',
        fields: { documentCode: 'IR', issuingState: 'BGR', nationality: 'UKR' },
      }),
    )
    expect(s.documentType).toBe('ICA')
    expect(s.warnings).toContain('residencePermit')
  })
  test('a document number over 20 characters (TD1 overflow) is flagged, 20 is not', () => {
    expect(
      suggest(parsedMrz({ documentNumber: 'ABCDEFGHIJKLMNOPQRSTUV' })).warnings,
    ).toContain('documentNumberTooLong')
    expect(
      suggest(parsedMrz({ documentNumber: 'ABCDEFGHIJKLMNOPQRST' })).warnings,
    ).not.toContain('documentNumberTooLong')
  })
  test('an issuing country with no ISO code asks for it by hand', () => {
    const s = suggest(parsedMrz({ fields: { issuingState: 'XBA' } }))
    expect(s.documentCountry).toBe('')
    expect(s.warnings).toContain('issuingCountryUnknown')
  })
})

describe('sex', () => {
  test('M and F are taken as they are, with no prompt', () => {
    expect(suggest(parsedMrz({ fields: { sex: 'male' } }))).toMatchObject({
      sex: 'M',
      sexNeedsPrompt: false,
    })
    expect(suggest(parsedMrz({ fields: { sex: 'female' } }))).toMatchObject({
      sex: 'F',
      sexNeedsPrompt: false,
    })
  })
  test.each(['nonspecified', null, undefined])(
    'sex %j is not prefilled and the guest is asked (ЕСТИ takes only M or F)',
    (sex) => {
      const s = suggest(parsedMrz({ fields: { sex } }))
      expect(s.sex).toBe('')
      expect(s.sexNeedsPrompt).toBe(true)
      expect(s.warnings).not.toContain('notVerified')
    },
  )
})

describe('names', () => {
  test('a possibly truncated name raises the flag; a repaired name line is flagged', () => {
    expect(
      suggest(parsedMrz({ nameMayBeTruncated: true })).nameMayBeTruncated,
    ).toBe(true)
    expect(suggest().nameMayBeTruncated).toBe(false)
    expect(suggest(parsedMrz({ nameLineRepaired: true })).warnings).toContain(
      'nameHardToRead',
    )
  })
  test('a foreigner keeps all given names as printed; the Latin hint splits first from middle', () => {
    const s = suggest(
      parsedMrz({ fields: { firstName: 'STOYAN HRISTOV  PETROV' } }),
    )
    expect(s).toMatchObject({
      firstName: 'STOYAN HRISTOV PETROV',
      middleName: '',
      latinFirstName: 'STOYAN',
      latinMiddleName: 'HRISTOV PETROV',
      lastName: 'SMITH',
    })
  })
  test('a mononym warns that ЕСТИ needs both names; no name at all asks to type them', () => {
    const mononym = suggest(
      parsedMrz({ fields: { lastName: 'SUKARNO', firstName: '' } }),
    )
    expect(mononym.latinLastName).toBe('SUKARNO')
    expect(mononym.firstName).toBe('')
    expect(mononym.warnings).toContain('singleName')
    expect(
      suggest(parsedMrz({ fields: { lastName: '', firstName: '' } })).warnings,
    ).toContain('noName')
  })
})

describe('citizenship', () => {
  test('a normal citizenship is alpha-2 with the raw code alongside', () => {
    const s = suggest()
    expect(s).toMatchObject({
      citizenship: 'GB',
      nationalityCode: 'GBR',
      citizenshipGroup: 'oecd',
      issueDateRequired: true,
    })
    expect(s.warnings).toEqual([])
  })
  test('the groups decide whether a date of issue is needed', () => {
    const pick = (nationality: string) => {
      const s = suggest(parsedMrz({ fields: { nationality } }))
      return [s.citizenshipGroup, s.issueDateRequired]
    }
    expect(pick('FRA')).toEqual(['eea_ch', true])
    expect(pick('UKR')).toEqual(['other', false])
    expect(pick('XXA')).toEqual([null, null])
  })
  test('a code that is no citizenship leaves it empty and warns', () => {
    const s = suggest(parsedMrz({ fields: { nationality: 'GBD' } }))
    expect(s.citizenship).toBe('')
    expect(s.nationalityCode).toBe('GBD')
    expect(s.warnings).toContain('britishNationalWithoutCitizenship')
  })
})

describe('Kosovo and limits', () => {
  test.each(['XKK', 'RKS'])(
    '%s gives XK for citizenship and country',
    (code) => {
      const s = suggest(
        parsedMrz({ fields: { nationality: code, issuingState: code } }),
      )
      expect(s).toMatchObject({
        citizenship: 'XK',
        documentCountry: 'XK',
        citizenshipGroup: 'other',
        issueDateRequired: false,
      })
      expect(s.warnings).toEqual([])
    },
  )
})

describe('check digits and shape', () => {
  test('a reading whose check digits failed is flagged', () => {
    expect(
      suggest(
        parsedMrz({ valid: false, invalidFields: ['birthDateCheckDigit'] }),
      ).warnings,
    ).toContain('notVerified')
  })
  test('the result is frozen and holds no expiry date', () => {
    const s = suggest(BG_ID_2024)
    expect(Object.isFrozen(s)).toBe(true)
    expect(Object.isFrozen(s.warnings)).toBe(true)
    expect(JSON.stringify(s)).not.toContain('2034')
    expect(Object.keys(s).join()).not.toMatch(/expir/i)
  })
})
