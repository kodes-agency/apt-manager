import { describe, expect, test } from 'vitest'
import { hashContent, isRowHashCurrent } from './row-hash'
import type { EstiContent } from './types'

const KEY = Buffer.alloc(32, 7)
const OTHER_KEY = Buffer.alloc(32, 8)

const CONTENT: EstiContent = {
  placeUin: 'СФ-3РФ-1Ц9-А0',
  registrationDate: '10.01.2027 15:00',
  identityNumber: '',
  firstName: 'Anna',
  middleName: '',
  lastName: 'Schmidt',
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
const hash = (content: EstiContent, key: Uint8Array = KEY): string =>
  hashContent(content, key)

describe('hashContent', () => {
  test('is the same for the same values and key', () => {
    expect(hash(CONTENT)).toBe(hash({ ...CONTENT }))
  })

  test('is a 64-character hex string', () => {
    expect(hash(CONTENT)).toMatch(/^[0-9a-f]{64}$/)
  })

  test('changes when any exported value changes', () => {
    const base = hash(CONTENT)
    for (const field of Object.keys(CONTENT) as (keyof EstiContent)[]) {
      expect(hash({ ...CONTENT, [field]: `${CONTENT[field]}x` })).not.toBe(base)
    }
  })

  test('changes with the key, so it is not a plain hash of personal data', () => {
    expect(hash(CONTENT)).not.toBe(hash(CONTENT, OTHER_KEY))
  })

  test('does not confuse values that move between neighbouring columns', () => {
    const a = { ...CONTENT, firstName: 'Ann', middleName: 'aX' }
    const b = { ...CONTENT, firstName: 'Anna', middleName: 'X' }
    expect(hash(a)).not.toBe(hash(b))
  })

  test.each([0, 1, 16, 31, 33])(
    'refuses a key of %i bytes: only a 32-byte derived key is safe (security L2)',
    (length) => {
      expect(() => hashContent(CONTENT, Buffer.alloc(length, 1))).toThrow(
        '32 bytes',
      )
    },
  )
})

describe('isRowHashCurrent (the export flow checks a planned row before export)', () => {
  test('is true when the stored hash matches the content built now', () => {
    expect(isRowHashCurrent(hash(CONTENT), CONTENT, KEY)).toBe(true)
  })

  test('is false when the data changed after planning', () => {
    const edited = { ...CONTENT, lastName: 'Schmid' }
    expect(isRowHashCurrent(hash(CONTENT), edited, KEY)).toBe(false)
  })

  test('is false for a purged (empty) hash', () => {
    expect(isRowHashCurrent(null, CONTENT, KEY)).toBe(false)
  })
})
