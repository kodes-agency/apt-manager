import { describe, expect, test } from 'vitest'
import { looksLikeFormula } from './formula-guard'

describe('looksLikeFormula', () => {
  test.each([
    '=1+1',
    '+1',
    '-1',
    '@A1',
    '\t1',
    '\r1',
    ' =1',
    '\u00A0+1',
    '\uFEFF=1',
    '\u200B@A1',
    '\u2060-1',
    '\n=1',
    '\uFF1D1',
    '\uFF0B1',
    '\uFF0D1',
    '\uFF20A1',
  ])('refuses %j', (value) => {
    expect(looksLikeFormula(value)).toBe(true)
  })

  test.each([
    '',
    '   ',
    'Ivan',
    'Smith-Jones',
    '"=1',
    '\u22121',
    '120.00',
    'СФ-3РФ-1Ц9-А0',
    '10.01.2027 15:00',
  ])('accepts %j', (value) => {
    expect(looksLikeFormula(value)).toBe(false)
  })
})
