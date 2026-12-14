import { describe, expect, test } from 'vitest'
import { MIN_READ_RATE, failures, judge, summarise } from './score'
import type { Expected, Outcome, Reading } from './score'

const EXPECTED: Expected = {
  documentNumber: 'AA0000000',
  format: 'TD1',
  firstName: 'SLAVINA GEORGIEVA',
  birthDate: '950801',
  expirationDate: '340617',
  nationality: 'BGR',
  issuingState: 'BGR',
  documentCode: 'ID',
  sex: 'female',
  personalNumber: '9508010133',

  lastName: 'IVANOVA',
  issueDate: '2024-06-17',
}
const reading = (over: Partial<Reading> = {}): Reading => ({
  valid: true,
  ...EXPECTED,
  issueStatus: 'deduced',
  issueDates: ['2024-06-17'],
  ...over,
})
const outcomes = (read: number, total: number): Outcome[] =>
  Array.from({ length: total }, (_, index) => ({
    verdict: index < read ? 'read' : 'unread',
    wrongDate: false,
  }))

describe('judge', () => {
  test('counts a valid read of the right document with the right date as read', () => {
    expect(judge(reading(), EXPECTED)).toEqual({
      verdict: 'read',
      wrongDate: false,
    })
  })

  test('counts nothing found, or failed check digits, as unread', () => {
    expect(judge(null, EXPECTED).verdict).toBe('unread')
    expect(judge(reading({ valid: false }), EXPECTED).verdict).toBe('unread')
  })

  test('counts a valid read of another number or surname as a misread', () => {
    expect(
      judge(reading({ documentNumber: 'AA0000001' }), EXPECTED).verdict,
    ).toBe('misread')
    expect(judge(reading({ lastName: 'IVANOVS' }), EXPECTED).verdict).toBe(
      'misread',
    )
  })

  test.each([
    'firstName',
    'format',
    'birthDate',
    'expirationDate',
    'nationality',
    'issuingState',
    'documentCode',
    'sex',
    'personalNumber',
  ])(
    'a different %s is a misread even with a matching surname and number',
    (field) => {
      expect(judge(reading({ [field]: 'different' }), EXPECTED).verdict).toBe(
        'misread',
      )
    },
  )

  test('flags a date of issue that is not the real one', () => {
    expect(
      judge(reading({ issueDates: ['2024-06-18'] }), EXPECTED).wrongDate,
    ).toBe(true)
  })

  test('accepts an ambiguous answer that holds the real date, and no date where none is expected', () => {
    expect(
      judge(
        reading({
          issueStatus: 'ambiguous',
          issueDates: ['2024-02-28', '2024-06-17'],
        }),
        EXPECTED,
      ).wrongDate,
    ).toBe(false)
    const german: Expected = { ...EXPECTED, issueDate: null }
    expect(
      judge(reading({ issueStatus: 'notRequired', issueDates: [] }), german)
        .wrongDate,
    ).toBe(false)
    expect(judge(reading(), german).wrongDate).toBe(true)
  })

  test('is silent about a date when the app offers none', () => {
    expect(
      judge(reading({ issueStatus: 'unknown', issueDates: [] }), EXPECTED)
        .wrongDate,
    ).toBe(false)
  })
})

describe('failures', () => {
  test('passes at the floor and below it by one read fails', () => {
    expect(MIN_READ_RATE).toBeCloseTo(22 / 24)
    expect(failures(summarise(outcomes(22, 24)))).toEqual([])
    expect(failures(summarise(outcomes(21, 24)))).toHaveLength(1)
  })

  test('fails on a misread or a wrong date at any rate', () => {
    const misread: Outcome[] = [
      ...outcomes(24, 24),
      { verdict: 'misread', wrongDate: true },
    ]
    expect(failures(summarise(misread))).toHaveLength(2)
  })

  test('fails when nothing was read', () => {
    expect(failures(summarise([]))).toContain('no photos were read')
  })
})
