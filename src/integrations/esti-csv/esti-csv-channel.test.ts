import { describe, expect, test } from 'vitest'
import type { EstiRow, RegistrationBatchInput } from '#/modules/registration'
import {
  ESTI_CSV_HEADER,
  createEstiCsvChannel,
  estiCsvFilename,
} from './esti-csv-channel'

const PLACE = 'СФ-3РФ-1Ц9-А0'

function row(
  patch: Partial<EstiRow['content']> = {},
  action: EstiRow['action'] = 'NEW',
): EstiRow {
  return {
    action,
    registerUin: 'reg-0001',
    content: {
      placeUin: PLACE,
      registrationDate: '10.01.2027 15:00',
      identityNumber: '8503070001',
      firstName: 'Иван',
      middleName: 'Петров',
      lastName: 'Иванов',
      birthDate: '07.03.1985',
      genderTypeCode: 'M',
      identityDocumentTypeCode: 'ICA',
      identityDocumentNumber: '123456789',
      identityDocumentCountryCode: 'BG',
      floor: '3',
      room: 'A10',
      checkInDate: '10.01.2027 15:00',
      checkOutDate: '13.01.2027 11:00',
      touristPackage: 'FALSE',
      avgNightPrice: '120.00',
      ...patch,
    },
  }
}

function batch(rows: readonly EstiRow[]): RegistrationBatchInput {
  return {
    batchId: '0192f1c0-7a3b-7d2e-9b1a-3c4d5e6f7a8b',
    placeUin: PLACE,
    apartmentCode: 'A10',
    generatedAt: new Date('2027-01-10T08:00:00Z'),
    rows,
  }
}

const channel = createEstiCsvChannel()
const BOM = '\uFEFF'

async function body(rows: readonly EstiRow[]): Promise<string> {
  const result = await channel.deliver(batch(rows))
  if (!result.ok) throw new Error(result.error.kind)
  return result.value.body
}

describe('createEstiCsvChannel', () => {
  test('is a manual file channel', () => {
    expect(channel.mode).toBe('manual_file')
  })

  test('the header is exactly the ЕСТИ column list, semicolon-separated', () => {
    expect(ESTI_CSV_HEADER).toBe(
      'AccomodationPlaceUin;AccomodationRegisterUin;RegistrationDate;IdentityNumber;FirstName;MiddleName;LastName;BirthDate;GenderTypeCode;IdentityDocumentTypeCode;IdentityDocumentNumber;IdentityDocumentCountryCode;Floor;Room;CheckInDate;CheckOutDate;TouristPackage;AvgNightPrice;RegistrationTypeCode',
    )
  })

  test('writes a BOM, the header, then one CRLF-separated line per row with no trailing line break', async () => {
    const text = await body([row(), row({ firstName: 'Мария' })])
    expect(text.startsWith(`${BOM}${ESTI_CSV_HEADER}\r\n`)).toBe(true)
    const lines = text.slice(1).split('\r\n')
    expect(lines).toHaveLength(3)
    expect(lines[1]).toBe(
      'СФ-3РФ-1Ц9-А0;reg-0001;10.01.2027 15:00;8503070001;Иван;Петров;Иванов;07.03.1985;M;ICA;123456789;BG;3;A10;10.01.2027 15:00;13.01.2027 11:00;FALSE;120.00;NEW',
    )
    expect(lines[2]).toContain(';Мария;')
  })

  test('every row has as many fields as the header', async () => {
    const lines = (await body([row()])).slice(1).split('\r\n')
    expect(lines[1]?.split(';')).toHaveLength(lines[0]?.split(';').length ?? -1)
  })

  test('keeps empty columns empty', async () => {
    const lines = (
      await body([row({ identityNumber: '', middleName: '' })])
    ).split('\r\n')
    expect(lines[1]).toContain(';reg-0001;10.01.2027 15:00;;Иван;;Иванов;')
  })

  test('escapes semicolons, quotes and line breaks in names', async () => {
    const text = await body([row({ lastName: 'Mc;"Donald"\nJr' })])
    expect(text).toContain(';"Mc;""Donald""\nJr";')
  })

  test('writes the row type of corrections', async () => {
    const text = await body([row({}, 'UPD'), row({}, 'DEL')])
    const lines = text.split('\r\n')
    expect(lines[1]?.endsWith(';UPD')).toBe(true)
    expect(lines[2]?.endsWith(';DEL')).toBe(true)
  })

  test('encodes Cyrillic as UTF-8 bytes', async () => {
    const bytes = Buffer.from(await body([row()]), 'utf8')
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
    expect(bytes.toString('utf8')).toContain('Иванов')
  })

  test('can leave the BOM out', async () => {
    const result = await createEstiCsvChannel({ writeBom: false }).deliver(
      batch([row()]),
    )
    expect(
      result.ok && result.value.body.startsWith('AccomodationPlaceUin;'),
    ).toBe(true)
  })

  test('rejects an empty batch', async () => {
    const result = await channel.deliver(batch([]))
    expect(result).toEqual({
      ok: false,
      error: { kind: 'empty_batch', detail: 'The batch has no rows' },
    })
  })

  test('rejects a row for another place without echoing guest data', async () => {
    const result = await channel.deliver(
      batch([row(), row({ placeUin: 'СФ-3РШ-1Ц9-А0' })]),
    )
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.kind).toBe('place_mismatch')
      expect(result.error.detail).not.toContain('Иван')
    }
  })

  test('returns the filename with the file', async () => {
    const result = await channel.deliver(batch([row()]))
    expect(result.ok && result.value.filename).toBe(
      'esti-A10-2027-01-10-3c4d5e6f7a8b.csv',
    )
  })

  test('a batch with an invalid date is an error, not a throw', async () => {
    const result = await channel.deliver({
      ...batch([row()]),
      generatedAt: new Date('nope'),
    })
    expect(result).toEqual({
      ok: false,
      error: {
        kind: 'invalid_batch',
        detail: 'The generation time is not a valid date',
      },
    })
  })

  test.each([
    ['identityDocumentNumber', "=cmd|'/C calc'!A0", 'IdentityDocumentNumber'],
    ['lastName', '+SUM(1)', 'LastName'],
    ['firstName', '-2+3', 'FirstName'],
    ['middleName', '@A1', 'MiddleName'],
    ['identityNumber', '\t=1', 'IdentityNumber'],
    ['lastName', '\r=1', 'LastName'],
    // L2: what a spreadsheet may still run after trimming or normalising the cell on import.
    ['firstName', ' =1+1', 'FirstName'],
    ['firstName', '\u00A0=1+1', 'FirstName'],
    ['firstName', '\uFEFF=1+1', 'FirstName'],
    ['firstName', '\u200B=1+1', 'FirstName'],
    ['firstName', '\n=1+1', 'FirstName'],
    ['firstName', '\uFF1D1+1', 'FirstName'],
    ['lastName', '\uFF20A1', 'LastName'],
  ] as const)(
    'refuses a %s Excel would run as a formula, naming row and column but not the value (D10)',
    async (field, value, header) => {
      const result = await channel.deliver(
        batch([row(), row({ [field]: value })]),
      )
      expect(result).toEqual({
        ok: false,
        error: {
          kind: 'invalid_batch',
          detail: `Row 2, column ${header}: the value starts like a spreadsheet formula`,
        },
      })
    },
  )

  test.each([
    ['a minus sign (U+2212)', '\u22121'],
    ['a quote before the sign', '"=1+1'],
    ['a blank cell', ''],
    ['only blanks', '   '],
  ])('%s is not a formula and is written as it is', async (_name, value) => {
    const result = await channel.deliver(batch([row({ middleName: value })]))
    expect(result.ok).toBe(true)
  })

  test('a value with a formula character inside, not at the start, is written as it is', async () => {
    const text = await body([row({ lastName: 'Smith-Jones' })])
    expect(text).toContain(';Smith-Jones;')
  })
})

describe('estiCsvFilename', () => {
  test('uses the Sofia day, not the UTC day', () => {
    expect(
      estiCsvFilename(
        'A11',
        new Date('2027-01-10T23:30:00Z'),
        'abcdefgh12345678',
      ),
    ).toBe('esti-A11-2027-01-11-efgh12345678.csv')
  })

  test('keeps only safe characters from the apartment code', () => {
    expect(
      estiCsvFilename(
        'A 1/0',
        new Date('2027-01-10T08:00:00Z'),
        'x'.repeat(20),
      ),
    ).toBe('esti-A-1-0-2027-01-10-xxxxxxxxxxxx.csv')
  })
})
