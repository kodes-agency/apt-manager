import { describe, expect, test } from 'vitest'
import { catalogueProblems } from '#/ui'
import { loadLiveScanner } from '#/modules/mrz'
import type { ParsedMrz, ScanResult } from '#/modules/mrz'
import { scannerMessages } from './messages'
import { scanFillOf } from './scan-fill'
import type { ScanNotice } from './scan-fill'

const TODAY = '2026-12-08'
const { scanResultOf } = await loadLiveScanner()

// Made-up readings after the public specimens (the shape the `mrz` parser gives), never a real person's; the ЕГН is
// made up with a valid checksum.
function reading(over: Partial<ParsedMrz> = {}): ParsedMrz {
  return {
    format: 'TD1',
    valid: true,
    documentNumber: 'AA0000000',
    invalidFields: [],
    nameLineRepaired: false,
    nameMayBeTruncated: false,
    personalNumberCheckOk: false,
    fields: {
      documentCode: 'ID',
      issuingState: 'BGR',
      nationality: 'BGR',
      birthDate: '950801',
      expirationDate: '340617',
      sex: 'female',
      lastName: 'IVANOVA',
      firstName: 'SLAVINA GEORGIEVA',
      optional2: '9508011238',
    },
    ...over,
  }
}
const GERMAN_ID = reading({
  documentNumber: 'T22000129',
  fields: {
    documentCode: 'ID',
    issuingState: 'D',
    nationality: 'D',
    birthDate: '640812',
    expirationDate: '201031',
    sex: null,
    lastName: 'MUSTERMANN',
    firstName: 'ERIKA',
  },
})

const fill = (mrz: ParsedMrz, nameAgreed = true) =>
  scanFillOf(scanResultOf(mrz, { today: TODAY, nameAgreed }))

describe('scanFillOf', () => {
  test('a Bulgarian ID card fills Cyrillic names, the ЕГН and the worked-out date of issue', () => {
    const result = fill(reading())
    expect(result.values).toEqual({
      citizenship: 'BG',
      firstName: 'СЛАВИНА',
      middleName: 'ГЕОРГИЕВА',
      lastName: 'ИВАНОВА',
      birthDate: '1995-08-01',
      sex: 'F',
      egn: '9508011238',
      documentType: 'ICA',
      documentNumber: 'AA0000000',
      documentCountry: 'BG',
      documentIssuedOn: '2024-06-17',
    })
    expect(result.notices).toEqual<ScanNotice[]>(['cyrillic', 'issueDeduced'])
    expect(result.issueChoices).toEqual([])
  })

  test('a German ID card with sex "<" asks for M or F and for the date of issue, and fills no sex', () => {
    const result = fill(GERMAN_ID)
    expect(result.values).toEqual({
      citizenship: 'DE',
      firstName: 'ERIKA',
      middleName: '',
      lastName: 'MUSTERMANN',
      birthDate: '1964-08-12',
      sex: '',
      egn: '',
      documentType: 'ICA',
      documentNumber: 'T22000129',
      documentCountry: 'DE',
      documentIssuedOn: '',
    })
    expect(result.notices).toEqual<ScanNotice[]>(['latin', 'sex', 'issueType'])
  })

  test('a name that fills its code line, or did not read the same twice, is flagged', () => {
    const result = fill(reading({ nameMayBeTruncated: true }), false)
    expect(result.notices).toEqual<ScanNotice[]>([
      'cyrillic',
      'truncated',
      'nameUnsure',
      'issueDeduced',
    ])
  })

  test('two possible dates of issue are offered as a pick, and nothing is pre-filled', () => {
    const ambiguous: ScanResult = {
      ...scanResultOf(reading(), { today: TODAY, nameAgreed: true }),
      issueDate: {
        status: 'ambiguous',
        candidates: [
          { date: '2020-02-28', years: 10 },
          { date: '2020-02-29', years: 10 },
        ],
      },
    }
    const result = scanFillOf(ambiguous)
    expect(result.issueChoices).toEqual(['2020-02-28', '2020-02-29'])
    expect(result.values.documentIssuedOn).toBe('')
    expect(result.notices).not.toContain('issueType')
  })

  test('a citizenship the document does not hold is asked, and the issue date is not asked while it is unknown', () => {
    const stateless = reading({
      fields: { ...reading().fields, nationality: 'XXA', issuingState: 'D' },
    })
    const result = fill(stateless)
    expect(result.values.citizenship).toBe('')
    expect(result.values.firstName).toBe('SLAVINA GEORGIEVA')
    expect(result.notices).toContain('citizenship')
    expect(result.notices).toContain('issueType')
  })

  test('a rescan with another document clears what the first one filled and the second did not read', () => {
    const britishPassport = reading({
      format: 'TD3',
      documentNumber: '123456789',
      fields: {
        documentCode: 'P',
        issuingState: 'GBR',
        nationality: 'GBR',
        birthDate: '850315',
        expirationDate: '300101',
        sex: 'male',
        lastName: 'SMITH',
        firstName: 'JOHN',
        personalNumber: '',
      },
    })
    // The card merges each scan over what it holds (GuestCard's applyScan).
    const card = { ...fill(reading()).values, ...fill(britishPassport).values }
    expect(card).toMatchObject({
      citizenship: 'GB',
      firstName: 'JOHN',
      lastName: 'SMITH',
      egn: '',
      middleName: '',
      documentIssuedOn: '',
      documentType: 'PAS',
    })
  })

  test('every notice has words in both languages', () => {
    expect(catalogueProblems(scannerMessages)).toEqual([])
  })
})
