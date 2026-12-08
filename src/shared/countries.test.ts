import { describe, expect, test } from 'vitest'
import {
  CITIZENSHIP_GROUP_BY_PRECEDENCE,
  COUNTRY_CODES,
  EEA_NON_EU,
  EU_MEMBERS,
  OECD_MEMBERS,
  citizenshipGroupOf,
  isCountryCode,
} from './countries'

describe('COUNTRY_CODES', () => {
  test('has the 249 officially assigned ISO 3166-1 codes, each two capital letters, without duplicates', () => {
    expect(COUNTRY_CODES).toHaveLength(249)
    expect(new Set(COUNTRY_CODES).size).toBe(249)
    for (const code of COUNTRY_CODES) expect(code).toMatch(/^[A-Z]{2}$/)
  })

  test('contains every membership set (a typo in a set would otherwise go unnoticed)', () => {
    for (const code of [...EU_MEMBERS, ...EEA_NON_EU, ...OECD_MEMBERS, 'CH']) {
      expect(isCountryCode(code)).toBe(true)
    }
  })
})

describe('isCountryCode', () => {
  test.each(['BG', 'DE', 'US', 'AX', 'SS'])('accepts %s', (code) => {
    expect(isCountryCode(code)).toBe(true)
  })

  test.each(['bg', 'BGR', 'B', '', 'XX', 'UK', 'EU', ' BG', '1A'])(
    'rejects %j',
    (code) => {
      expect(isCountryCode(code)).toBe(false)
    },
  )

  test.each([null, undefined, 12, {}])('rejects the non-string %j', (value) => {
    expect(isCountryCode(value)).toBe(false)
  })
})

describe('membership sets', () => {
  test('the EU has 27 members, including Bulgaria and Croatia, without the UK', () => {
    expect(EU_MEMBERS).toHaveLength(27)
    expect(EU_MEMBERS).toContain('BG')
    expect(EU_MEMBERS).toContain('HR')
    expect(EU_MEMBERS).not.toContain('GB')
  })

  test('the EEA outside the EU is Iceland, Liechtenstein and Norway', () => {
    expect([...EEA_NON_EU].sort()).toEqual(['IS', 'LI', 'NO'])
  })

  test('the OECD has 38 members', () => {
    expect(OECD_MEMBERS).toHaveLength(38)
    expect(OECD_MEMBERS).toContain('US')
    expect(OECD_MEMBERS).toContain('GB')
    expect(OECD_MEMBERS).toContain('CR')
  })
})

describe('citizenshipGroupOf', () => {
  test('Bulgaria is its own group even though it is also in the EU', () => {
    expect(citizenshipGroupOf('BG')).toBe('bg')
  })

  test.each(['DE', 'FR', 'HR', 'IS', 'LI', 'NO', 'CH'])(
    '%s is EU/EEA/Swiss',
    (code) => {
      expect(citizenshipGroupOf(code)).toBe('eea_ch')
    },
  )

  test('an EU country that is also in the OECD is eea_ch, not oecd', () => {
    expect(citizenshipGroupOf('FR')).toBe('eea_ch')
    expect(citizenshipGroupOf('IE')).toBe('eea_ch')
  })

  test.each(['US', 'GB', 'JP', 'KR', 'TR', 'AU', 'CA', 'IL', 'MX'])(
    '%s is OECD',
    (code) => {
      expect(citizenshipGroupOf(code)).toBe('oecd')
    },
  )

  test.each(['UA', 'RS', 'MK', 'CN', 'IN', 'BR', 'RU', 'AL', 'MD'])(
    '%s is other',
    (code) => {
      expect(citizenshipGroupOf(code)).toBe('other')
    },
  )

  test('every valid code lands in exactly one group', () => {
    for (const code of COUNTRY_CODES) {
      expect(CITIZENSHIP_GROUP_BY_PRECEDENCE).toContain(
        citizenshipGroupOf(code),
      )
    }
  })

  test.each(['', 'bg', 'XX', 'BGR'])(
    'throws for the invalid code %j',
    (code) => {
      expect(() => citizenshipGroupOf(code)).toThrow(RangeError)
    },
  )
})

describe('user-assigned codes', () => {
  test('Kosovo (XK) is accepted and belongs to the other group', () => {
    expect(isCountryCode('XK')).toBe(true)
    expect(citizenshipGroupOf('XK')).toBe('other')
  })

  test('other unassigned codes are still rejected', () => {
    expect(isCountryCode('XA')).toBe(false)
    expect(isCountryCode('xk')).toBe(false)
  })
})
