import { describe, expect, test } from 'vitest'
import { scanResultOf } from './scan-result'
import {
  BG_ID_2024,
  BG_PASSPORT,
  DE_PASSPORT,
  parsedMrz,
} from './test-fixtures.test-support'

const TODAY = '2026-12-08'

describe('scanResultOf', () => {
  test.each(['340431', '340230'])(
    'an impossible expiry %s that passed the check digits does not throw; the date of issue is asked',
    (expirationDate) => {
      const reading = parsedMrz({
        ...BG_ID_2024,
        fields: { ...BG_ID_2024.fields, expirationDate },
      })
      const result = scanResultOf(reading, { today: TODAY, nameAgreed: true })
      expect(result.issueDate.candidates).toEqual([])
      expect(result.suggestions.birthDate).toBe('1995-08-01')
    },
  )

  test('a Bulgarian ID card gets Cyrillic names, the ЕГН and the date of issue worked out from the expiry', () => {
    const result = scanResultOf(BG_ID_2024, { today: TODAY, nameAgreed: true })
    expect(result.document).toBe('id')
    expect(result.cyrillic).toEqual({
      firstName: 'СЛАВИНА',
      middleName: 'ГЕОРГИЕВА',
      lastName: 'ИВАНОВА',
    })
    expect(result.suggestions.egn).toBe('9508010133')
    expect(result.suggestions.firstName).toBe('')
    expect(result.issueDate).toEqual({
      status: 'deduced',
      candidates: [{ date: '2024-06-17', years: 10 }],
    })
    expect(result.nameAgreed).toBe(true)
  })

  test('a Bulgarian passport is a passport', () => {
    const result = scanResultOf(BG_PASSPORT, {
      today: TODAY,
      nameAgreed: false,
    })
    expect(result.document).toBe('passport')
    expect(result.cyrillic?.lastName).toBe('ИВАНОВА')
    expect(result.nameAgreed).toBe(false)
  })

  test('a foreign document keeps its Latin names and asks for the date of issue', () => {
    const result = scanResultOf(DE_PASSPORT, { today: TODAY, nameAgreed: true })
    expect(result.cyrillic).toBeNull()
    expect(result.suggestions.firstName).toBe('ERIKA')
    expect(result.suggestions.lastName).toBe('MUSTERMANN')
    expect(result.suggestions.citizenship).toBe('DE')
    expect(result.issueDate.status).toBe('unknown')
  })

  test('a reading whose check digits failed gives no date of issue', () => {
    const failed = parsedMrz({
      ...BG_ID_2024,
      valid: false,
      invalidFields: ['expirationDate'],
    })
    expect(
      scanResultOf(failed, { today: TODAY, nameAgreed: true }).issueDate.status,
    ).toBe('skipped')
  })

  test('the result is frozen and holds no code lines or expiry date', () => {
    const result = scanResultOf(BG_ID_2024, { today: TODAY, nameAgreed: true })
    expect(Object.isFrozen(result)).toBe(true)
    expect(JSON.stringify(result)).not.toMatch(/340617|2034-06-17|<</)
  })
})
