import { describe, expect, test } from 'vitest'
import { parseEstiRegistrationId } from './esti-registration-id'

describe('parseEstiRegistrationId', () => {
  test.each([
    ['R-2027/00451', 'R-2027/00451'],
    ['  123456  ', '123456'],
    ['a.b_c-d/e', 'a.b_c-d/e'],
  ])('accepts %j as %j', (raw, expected) => {
    expect(parseEstiRegistrationId(raw)).toEqual({ ok: true, value: expected })
  })

  test('an empty value clears the id', () => {
    expect(parseEstiRegistrationId('   ')).toEqual({ ok: true, value: null })
  })

  test.each([
    '=1+1',
    '-12',
    '+12',
    '@SUM(A1)',
    'has space',
    'x'.repeat(65),
    'a;b',
  ])('refuses %j', (raw) => {
    expect(parseEstiRegistrationId(raw)).toEqual({
      ok: false,
      error: 'invalid',
    })
  })
})

describe('parseEstiRegistrationId letters', () => {
  test.each(['СФ-2027/00451', 'Р.1_2', 'abc'])('accepts %j', (raw) => {
    expect(parseEstiRegistrationId(raw)).toEqual({ ok: true, value: raw })
  })

  test.each(['＝1', '＋1', '－1', '＠x', '\t=1', ' =1+1'])(
    'refuses %j',
    (raw) => {
      expect(parseEstiRegistrationId(raw)).toEqual({
        ok: false,
        error: 'invalid',
      })
    },
  )
})
