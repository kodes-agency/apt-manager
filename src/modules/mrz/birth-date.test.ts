import { describe, expect, test } from 'vitest'
import { expiryDateOf, resolveBirthDate } from './birth-date'
import { BG_PASSPORT, egn, parsedMrz } from './test-fixtures.test-support'

const TODAY = '2026-11-22'

describe('resolveBirthDate', () => {
  test('a foreigner born in 2005 gets the 2000s', () => {
    expect(
      resolveBirthDate({
        yymmdd: '050315',
        egn: '',
        expiryDate: '2030-01-01',
        today: TODAY,
      }),
    ).toEqual({ date: '2005-03-15', warnings: [] })
  })
  test('an adult born in the 1900s gets no warning', () => {
    expect(
      resolveBirthDate({
        yymmdd: '850315',
        egn: '',
        expiryDate: '2030-01-01',
        today: TODAY,
      }),
    ).toEqual({ date: '1985-03-15', warnings: [] })
  })
  test('a date that would lie in the future moves back 100 years, without a warning', () => {
    expect(
      resolveBirthDate({
        yymmdd: '261201',
        egn: '',
        expiryDate: '',
        today: TODAY,
      }),
    ).toEqual({ date: '1926-12-01', warnings: [] })
  })
  test('born today counts as before the end of today: not moved back', () => {
    expect(
      resolveBirthDate({
        yymmdd: '261122',
        egn: '',
        expiryDate: '',
        today: TODAY,
      }).date,
    ).toBe('2026-11-22')
  })
  test('a birth date on or after the expiry date moves back 100 years', () => {
    // a 2005 birth on a document that expired in 1999 cannot be; neither can a birth on the expiry day itself
    expect(
      resolveBirthDate({
        yymmdd: '050315',
        egn: '',
        expiryDate: '2005-03-15',
        today: TODAY,
      }).date,
    ).toBe('1905-03-15')
    expect(
      resolveBirthDate({
        yymmdd: '050315',
        egn: '',
        expiryDate: '2005-03-16',
        today: TODAY,
      }).date,
    ).toBe('2005-03-15')
  })
  test('a Bulgarian takes the century from a valid ЕГН that matches the MRZ date', () => {
    expect(
      resolveBirthDate({
        yymmdd: '050315',
        egn: egn(2005, 3, 15),
        expiryDate: '',
        today: TODAY,
      }).date,
    ).toBe('2005-03-15')
  })
  test('an ЕГН that fails its checksum, or disagrees with the MRZ date, is not used', () => {
    const good = egn(1985, 8, 1)
    const bad = good.slice(0, 9) + String((Number(good[9]) + 1) % 10)
    expect(
      resolveBirthDate({
        yymmdd: '850801',
        egn: bad,
        expiryDate: '',
        today: TODAY,
      }).date,
    ).toBe('1985-08-01')
    expect(
      resolveBirthDate({
        yymmdd: '850802',
        egn: good,
        expiryDate: '',
        today: TODAY,
      }).date,
    ).toBe('1985-08-02')
  })
  test('an impossible age (over 120, from a 1800s ЕГН) is flagged', () => {
    expect(
      resolveBirthDate({
        yymmdd: '900501',
        egn: egn(1890, 5, 1),
        expiryDate: '',
        today: TODAY,
      }),
    ).toEqual({
      date: '1890-05-01',
      warnings: ['birthYearOver120'],
    })
  })
  test.each(['85<<<<', '', null, undefined, '8503', 'ABCDEF'])(
    'an incomplete birth date %j asks the guest',
    (yymmdd) => {
      expect(
        resolveBirthDate({ yymmdd, egn: '', expiryDate: '', today: TODAY }),
      ).toEqual({ date: '', warnings: ['birthDateIncomplete'] })
    },
  )
  test('an impossible calendar date asks the guest', () => {
    expect(
      resolveBirthDate({
        yymmdd: '850231',
        egn: '',
        expiryDate: '',
        today: TODAY,
      }).date,
    ).toBe('')
  })
})

describe('expiryDateOf', () => {
  test('gives the expiry as an ISO date', () => {
    expect(expiryDateOf(BG_PASSPORT, TODAY)).toBe('2015-03-20')
  })
  test('puts an expiry more than 50 years ahead in the last century', () => {
    expect(
      expiryDateOf(parsedMrz({ fields: { expirationDate: '991231' } }), TODAY),
    ).toBe('1999-12-31')
    expect(
      expiryDateOf(parsedMrz({ fields: { expirationDate: '761122' } }), TODAY),
    ).toBe('2076-11-22')
  })
  test('gives nothing when the check digits did not verify the reading or the date is not whole', () => {
    expect(expiryDateOf(parsedMrz({ valid: false }), TODAY)).toBe('')
    expect(
      expiryDateOf(parsedMrz({ fields: { expirationDate: '3001<<' } }), TODAY),
    ).toBe('')
    expect(
      expiryDateOf(parsedMrz({ fields: { expirationDate: null } }), TODAY),
    ).toBe('')
  })
  test('gives nothing for a day the calendar does not have, even when the check digits pass', () => {
    for (const expirationDate of ['340431', '340230', '330229'])
      expect(
        expiryDateOf(parsedMrz({ fields: { expirationDate } }), TODAY),
      ).toBe('')
    expect(
      expiryDateOf(parsedMrz({ fields: { expirationDate: '320229' } }), TODAY),
    ).toBe('2032-02-29')
  })
})
