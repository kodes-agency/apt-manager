import { describe, expect, test } from 'vitest'
import { ALPHA3_TO_ALPHA2 } from './alpha3-to-alpha2'
import { citizenshipGroup, citizenshipOf, toAlpha3 } from './citizenship'

const EU_27 = [
  'AUT',
  'BEL',
  'HRV',
  'CYP',
  'CZE',
  'DNK',
  'EST',
  'FIN',
  'FRA',
  'DEU',
  'GRC',
  'HUN',
  'IRL',
  'ITA',
  'LVA',
  'LTU',
  'LUX',
  'MLT',
  'NLD',
  'POL',
  'PRT',
  'ROU',
  'SVK',
  'SVN',
  'ESP',
  'SWE',
]
const OECD_38 = [
  'AUS',
  'AUT',
  'BEL',
  'CAN',
  'CHL',
  'COL',
  'CRI',
  'CZE',
  'DNK',
  'EST',
  'FIN',
  'FRA',
  'DEU',
  'GRC',
  'HUN',
  'ISL',
  'IRL',
  'ISR',
  'ITA',
  'JPN',
  'KOR',
  'LVA',
  'LTU',
  'LUX',
  'MEX',
  'NLD',
  'NZL',
  'NOR',
  'POL',
  'PRT',
  'SVK',
  'SVN',
  'ESP',
  'SWE',
  'CHE',
  'TUR',
  'GBR',
  'USA',
]

describe('alpha-3 to alpha-2 table', () => {
  test('maps ISO codes, is frozen and has codes of the form XXX -> XX, and the ICAO D', () => {
    expect(ALPHA3_TO_ALPHA2['BGR']).toBe('BG')
    expect(ALPHA3_TO_ALPHA2['DEU']).toBe('DE')
    expect(Object.isFrozen(ALPHA3_TO_ALPHA2)).toBe(true)
    for (const [alpha3, alpha2] of Object.entries(ALPHA3_TO_ALPHA2)) {
      expect(alpha3).toMatch(/^([A-Z]{3}|D)$/)
      expect(alpha2).toMatch(/^[A-Z]{2}$/)
    }
  })
})

describe('toAlpha3', () => {
  test('writes the ICAO "D" as DEU and keeps everything else', () => {
    expect(toAlpha3('D')).toBe('DEU')
    expect(toAlpha3('BGR')).toBe('BGR')
    expect(toAlpha3(null)).toBe('')
  })
})

describe('citizenshipOf', () => {
  test('a normal citizenship is kept, the German D is normalised', () => {
    expect(citizenshipOf('GBR')).toEqual({ alpha3: 'GBR', warning: null })
    expect(citizenshipOf('D')).toEqual({ alpha3: 'DEU', warning: null })
  })
  test.each(['XXA', 'XXB', 'XXC', 'XXX', 'UNO', 'UNA', 'UNK', 'EUE', ''])(
    '%s is not a citizenship',
    (code) => {
      expect(citizenshipOf(code)).toEqual({
        alpha3: '',
        warning: 'citizenshipMissing',
      })
    },
  )
  test.each(['GBD', 'GBN', 'GBO', 'GBS', 'GBP'])(
    '%s asks the guest and says they may be a British national',
    (code) => {
      expect(citizenshipOf(code)).toEqual({
        alpha3: '',
        warning: 'britishNationalWithoutCitizenship',
      })
    },
  )
  test('a code that is no country asks the guest', () => {
    expect(citizenshipOf('ZZZ')).toEqual({
      alpha3: '',
      warning: 'citizenshipUnknown',
    })
  })
  test.each(['XKK', 'RKS'])('Kosovo %s is XK, a known country', (code) => {
    expect(citizenshipOf(code)).toEqual({ alpha3: code, warning: null })
    expect(citizenshipGroup(code)).toBe('other')
  })
})

describe('citizenshipGroup', () => {
  test('Bulgaria first, then EU-27 + EEA + Switzerland, including the German D', () => {
    expect(citizenshipGroup('BGR')).toBe('bg')
    expect(EU_27).toHaveLength(26)
    for (const code of [...EU_27, 'ISL', 'LIE', 'NOR', 'CHE', 'D'])
      expect(citizenshipGroup(code), code).toBe('eea_ch')
  })
  test('the 38 OECD members outside the EU/EEA/CH are oecd', () => {
    expect(OECD_38).toHaveLength(38)
    const european = new Set([...EU_27, 'ISL', 'LIE', 'NOR', 'CHE'])
    for (const code of OECD_38)
      expect(citizenshipGroup(code), code).toBe(
        european.has(code) ? 'eea_ch' : 'oecd',
      )
  })
  test('other known countries are other; empty, non-citizenship and unknown codes have no group (null)', () => {
    for (const code of ['UKR', 'CHN', 'BRA', 'SRB', 'XKK'])
      expect(citizenshipGroup(code), code).toBe('other')
    for (const code of ['', null, undefined, 'XXA', 'GBN', 'ZZZ'])
      expect(citizenshipGroup(code), String(code)).toBeNull()
  })
})
