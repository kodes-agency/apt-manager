// Test-only builders for parsed MRZ readings (the shape the `mrz` package gives) and Bulgarian ЕГН numbers.
// The parser itself is not in the app yet, so tests describe a reading directly.
import type { ParsedMrz, ParsedMrzFields } from './types'

const EGN_WEIGHTS = [2, 4, 8, 5, 10, 9, 7, 3, 6]

/** Bulgarian ЕГН: YYMMDD with month +40 for the 2000s and +20 for the 1800s, a 3-digit serial and the checksum. */
export function egn(
  year: number,
  month: number,
  day: number,
  serial = '123',
): string {
  const monthCode = year >= 2000 ? month + 40 : year < 1900 ? month + 20 : month
  const body = `${String(year % 100).padStart(2, '0')}${String(monthCode).padStart(2, '0')}${String(day).padStart(2, '0')}${serial}`
  const sum = [...body].reduce(
    (acc, digit, index) => acc + Number(digit) * (EGN_WEIGHTS[index] ?? 0),
    0,
  )
  return body + String((sum % 11) % 10)
}

export interface ParsedMrzOverrides extends Partial<Omit<ParsedMrz, 'fields'>> {
  readonly fields?: ParsedMrzFields
}

const BASE_FIELDS: ParsedMrzFields = {
  documentCode: 'P',
  issuingState: 'GBR',
  nationality: 'GBR',
  birthDate: '850315',
  expirationDate: '300101',
  sex: 'male',
  lastName: 'SMITH',
  firstName: 'JOHN',
  personalNumber: '',
}

/** A check-digit-valid British passport reading; every part can be replaced. */
export function parsedMrz({
  fields,
  ...rest
}: ParsedMrzOverrides = {}): ParsedMrz {
  return Object.freeze({
    format: 'TD3',
    valid: true,
    documentNumber: '123456789',
    invalidFields: Object.freeze([]),
    nameLineRepaired: false,
    nameMayBeTruncated: false,
    personalNumberCheckOk: false,
    ...rest,
    fields: Object.freeze({ ...BASE_FIELDS, ...fields }),
  })
}

// Ministry of Interior specimens (public domain, docs/research/mrz-esti.md section 3), as the parser reads them.
export const BG_ID_2024: ParsedMrz = parsedMrz({
  format: 'TD1',
  documentNumber: 'AA0000000',
  fields: {
    documentCode: 'ID',
    issuingState: 'BGR',
    nationality: 'BGR',
    birthDate: '950801',
    expirationDate: '340617',
    sex: 'female',
    lastName: 'IVANOVA',
    firstName: 'SLAVINA GEORGIEVA',
    optional2: '9508010133',
  },
})
export const BG_ID_2010: ParsedMrz = parsedMrz({
  format: 'TD1',
  documentNumber: '600000000',
  fields: {
    documentCode: 'ID',
    issuingState: 'BGR',
    nationality: 'BGR',
    birthDate: '850801',
    expirationDate: '190801',
    sex: 'female',
    lastName: 'IVANOVA',
    firstName: 'MARITSA RADNEVA',
    optional2: '8508010133',
  },
})
export const BG_PASSPORT: ParsedMrz = parsedMrz({
  documentNumber: '300000000',
  personalNumberCheckOk: true,
  fields: {
    documentCode: 'P',
    issuingState: 'BGR',
    nationality: 'BGR',
    birthDate: '850801',
    expirationDate: '150320',
    sex: 'female',
    lastName: 'IVANOVA',
    firstName: 'MARITSA RADNEVA',
    personalNumber: '8508010133',
  },
})
// Germany is "D" in the MRZ, not "DEU".
export const DE_PASSPORT: ParsedMrz = parsedMrz({
  documentNumber: 'C01X00T47',
  fields: {
    documentCode: 'P',
    issuingState: 'D',
    nationality: 'D',
    birthDate: '640812',
    expirationDate: '270228',
    sex: 'female',
    lastName: 'MUSTERMANN',
    firstName: 'ERIKA',
    personalNumber: '',
  },
})
