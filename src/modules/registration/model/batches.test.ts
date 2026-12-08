import { describe, expect, test } from 'vitest'
import { buildExportBatches } from './batches'
import type { ExportCandidate } from './batches'
import type { EstiContent } from './types'

function content(placeUin: string, lastName = 'Schmidt'): EstiContent {
  return {
    placeUin,
    registrationDate: '10.01.2027 15:00',
    identityNumber: '',
    firstName: 'Anna',
    middleName: '',
    lastName,
    birthDate: '30.11.1990',
    genderTypeCode: 'F',
    identityDocumentTypeCode: 'PAS',
    identityDocumentNumber: 'C01X00T47',
    identityDocumentCountryCode: 'DE',
    floor: '3',
    room: 'A10',
    checkInDate: '10.01.2027 15:00',
    checkOutDate: '13.01.2027 11:00',
    touristPackage: 'FALSE',
    avgNightPrice: '120.00',
  }
}

let n = 0
function candidate(
  patch: Partial<ExportCandidate> & { action: ExportCandidate['action'] },
): ExportCandidate {
  n += 1
  const placeUin = patch.placeUin ?? 'PLACE-A10'
  return {
    registrationId: `r${n}`,
    apartmentId: 'apt-a10',
    apartmentCode: 'A10',
    placeUin,
    registerUin: `uin-${n}`,
    estiRegistrationId: null,
    content: content(placeUin),
    ...patch,
  }
}

describe('buildExportBatches', () => {
  test('puts NEW rows before UPD and DEL, keeping the order inside each kind', () => {
    const rows = [
      candidate({ action: 'DEL', registrationId: 'del' }),
      candidate({ action: 'NEW', registrationId: 'new-1' }),
      candidate({ action: 'UPD', registrationId: 'upd' }),
      candidate({ action: 'NEW', registrationId: 'new-2' }),
    ]
    const { batches } = buildExportBatches(rows, { correctionsInCsv: true })
    expect(batches).toHaveLength(1)
    expect(batches[0]?.registrationIds).toEqual([
      'new-1',
      'new-2',
      'upd',
      'del',
    ])
    expect(batches[0]?.rowCount).toBe(4)
    expect(batches[0]?.counts).toEqual({ NEW: 2, UPD: 1, DEL: 1 })
  })

  test('makes one batch per place, ordered by place uin', () => {
    const rows = [
      candidate({
        action: 'NEW',
        placeUin: 'PLACE-A11',
        apartmentId: 'apt-a11',
        apartmentCode: 'A11',
      }),
      candidate({ action: 'NEW' }),
    ]
    const { batches } = buildExportBatches(rows, { correctionsInCsv: true })
    expect(
      batches.map((b) => [b.placeUin, b.apartmentCode, b.rowCount]),
    ).toEqual([
      ['PLACE-A10', 'A10', 1],
      ['PLACE-A11', 'A11', 1],
    ])
  })

  test('leaves UPD and DEL out and lists them as due while corrections are off', () => {
    const rows = [
      candidate({ action: 'NEW', registrationId: 'new' }),
      candidate({ action: 'UPD', registrationId: 'upd', registerUin: 'u-upd' }),
      candidate({ action: 'DEL', registrationId: 'del', registerUin: 'u-del' }),
    ]
    const result = buildExportBatches(rows, { correctionsInCsv: false })
    expect(result.batches[0]?.registrationIds).toEqual(['new'])
    expect(result.batches[0]?.rowCount).toBe(1)
    expect(result.correctionsDue).toEqual([
      {
        registrationId: 'upd',
        apartmentId: 'apt-a10',
        placeUin: 'PLACE-A10',
        action: 'UPD',
        registerUin: 'u-upd',
      },
      {
        registrationId: 'del',
        apartmentId: 'apt-a10',
        placeUin: 'PLACE-A10',
        action: 'DEL',
        registerUin: 'u-del',
      },
    ])
  })

  test('makes no batch when only corrections are waiting and they are off', () => {
    const result = buildExportBatches([candidate({ action: 'DEL' })], {
      correctionsInCsv: false,
    })
    expect(result.batches).toEqual([])
    expect(result.correctionsDue).toHaveLength(1)
  })

  test('returns nothing for nothing', () => {
    expect(buildExportBatches([], { correctionsInCsv: true })).toEqual({
      batches: [],
      correctionsDue: [],
    })
  })

  test('corrections are never listed as due when they are in the CSV', () => {
    expect(
      buildExportBatches([candidate({ action: 'UPD' })], {
        correctionsInCsv: true,
      }).correctionsDue,
    ).toEqual([])
  })

  test('the register column holds our register uin by default', () => {
    const rows = [
      candidate({
        action: 'UPD',
        registerUin: 'ours',
        estiRegistrationId: 'portal-7',
      }),
    ]
    expect(
      buildExportBatches(rows, { correctionsInCsv: true }).batches[0]?.rows[0]
        ?.registerUin,
    ).toBe('ours')
  })

  test('the register column of corrections can hold the id the portal showed', () => {
    const rows = [
      candidate({
        action: 'UPD',
        registerUin: 'ours',
        estiRegistrationId: 'portal-7',
      }),
      candidate({
        action: 'DEL',
        registerUin: 'ours-2',
        estiRegistrationId: null,
      }),
      candidate({
        action: 'NEW',
        registerUin: 'ours-3',
        estiRegistrationId: 'portal-9',
      }),
    ]
    const { batches } = buildExportBatches(rows, {
      correctionsInCsv: true,
      correctionIdSource: 'esti_registration_id',
    })
    expect(batches[0]?.rows.map((r) => r.registerUin)).toEqual([
      'ours-3',
      'portal-7',
      'ours-2',
    ])
  })

  test('does not change the input', () => {
    const rows = [candidate({ action: 'DEL' }), candidate({ action: 'NEW' })]
    const copy = [...rows]
    buildExportBatches(rows, { correctionsInCsv: true })
    expect(rows).toEqual(copy)
  })
})
