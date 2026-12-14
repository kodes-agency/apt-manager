import { beforeAll, describe, expect, test } from 'vitest'
import { cleanOcrText, findMrzCandidates, parseMrzText } from './parse'
import type { MrzParse } from './parse'
import type { ParsedMrz } from './types'
import { td1, td3 } from './mrz-lines.test-support'
import type { Td3Spec } from './mrz-lines.test-support'
import { egn } from './test-fixtures.test-support'

// The real parser, loaded the way the app loads it (dynamic import only). Assigning it here also checks that the
// `mrz` package's parse() fits the MrzParse type.
let mrzParse: MrzParse
beforeAll(async () => {
  const { parse } = await import('mrz')
  mrzParse = parse
})

const read = (lines: readonly string[]): ParsedMrz | null =>
  parseMrzText(lines.join('\n'), mrzParse)
const readOrFail = (lines: readonly string[]): ParsedMrz => {
  const result = read(lines)
  if (!result) throw new Error('nothing read')
  return result
}

// Ministry of Interior specimens (public domain), see docs/research/mrz-esti.md §3
const BG_ID_2024 = [
  'IDBGRAA00000000<<<<<<<<<<<<<<<',
  '9508015F3406175BGR9508010133<0',
  'IVANOVA<<SLAVINA<GEORGIEVA<<<<',
]
const BG_PASSPORT = [
  'P<BGRIVANOVA<<MARITSA<RADNEVA<<<<<<<<<<<<<<<',
  '3000000001BGR8508018F15032098508010133<<<<54',
]
// German passport specimen: Germany is "D" in the MRZ, not "DEU"
const DE_PASSPORT = [
  'P<D<<MUSTERMANN<<ERIKA<<<<<<<<<<<<<<<<<<<<<<',
  'C01X00T478D<<6408125F2702283<<<<<<<<<<<<<<<4',
]

const gbPassport = (overrides: Partial<Td3Spec> = {}): [string, string] =>
  td3({
    issuer: 'GBR',
    name: 'SMITH<<JOHN',
    number: '123456789',
    nationality: 'GBR',
    birth: '850315',
    sex: 'M',
    expiry: '300101',
    ...overrides,
  })
const petrovCard = (): [string, string, string] =>
  td1({
    issuer: 'BGR',
    number: 'AB1234567',
    birth: '900115',
    sex: 'M',
    expiry: '340520',
    nationality: 'BGR',
    optional2: egn(1990, 1, 15),
    name: 'PETROV<<STOYAN<HRISTOV',
  })
/** Replace the digit at `index` with the next one, so its check digit fails. */
const bumpDigit = (line: string, index: number): string =>
  line.slice(0, index) +
  String((Number(line[index]) + 1) % 10) +
  line.slice(index + 1)

describe('cleanOcrText and findMrzCandidates', () => {
  test('cleanOcrText uppercases, strips spaces and maps look-alikes of <', () => {
    expect(cleanOcrText('idbgr aa0000 «<‹(\n\n  x ')).toEqual([
      'IDBGRAA0000<<<<',
      'X',
    ])
  })

  test('findMrzCandidates finds a TD1 block among noise lines', () => {
    const found = findMrzCandidates([
      'REPUBLIC OF BULGARIA',
      ...BG_ID_2024,
      'NOISE',
    ])
    expect(
      found.some(
        (c) => c.format === 'TD1' && c.lines.join('') === BG_ID_2024.join(''),
      ),
    ).toBe(true)
  })

  test('findMrzCandidates repairs lines that are one character too short or long', () => {
    const damaged = [
      BG_ID_2024[0]?.slice(0, 29) ?? '',
      BG_ID_2024[1] ?? '',
      `${BG_ID_2024[2]}<`,
    ]
    expect(
      findMrzCandidates(damaged).some(
        (c) => c.format === 'TD1' && c.lines.every((l) => l.length === 30),
      ),
    ).toBe(true)
  })
})

describe('parseMrzText: specimens and check digits', () => {
  test('returns a valid TD1 result for the Bulgarian ID card specimen', () => {
    const r = readOrFail(BG_ID_2024)
    expect(r.valid).toBe(true)
    expect(r.format).toBe('TD1')
    expect(r.fields.optional2).toBe('9508010133')
    expect(r.documentNumber).toBe('AA0000000')
  })

  test('returns a valid TD3 result for the Bulgarian passport specimen', () => {
    const r = readOrFail(['NOISE LINE', ...BG_PASSPORT])
    expect(r.valid).toBe(true)
    expect(r.format).toBe('TD3')
    expect(r.fields.personalNumber).toBe('8508010133')
  })

  test('reads the German passport specimen, whose issuer is D', () => {
    const r = readOrFail(DE_PASSPORT)
    expect(r.valid).toBe(true)
    expect(r.fields.issuingState).toBe('D')
    expect(r.fields.lastName).toBe('MUSTERMANN')
    expect(r.fields.firstName).toBe('ERIKA')
  })

  test('autocorrects an O read instead of 0 in a numeric field', () => {
    const ocr = [
      BG_ID_2024[0] ?? '',
      BG_ID_2024[1]?.replace('9508015', '95O8015') ?? '',
      BG_ID_2024[2] ?? '',
    ]
    expect(readOrFail(ocr).valid).toBe(true)
  })

  test('reports invalid when a check digit fails', () => {
    const ocr = [
      BG_ID_2024[0] ?? '',
      BG_ID_2024[1]?.replace('9508015', '9508025') ?? '',
      BG_ID_2024[2] ?? '',
    ]
    const r = readOrFail(ocr)
    expect(r.valid).toBe(false)
    expect(r.invalidFields.length).toBeGreaterThan(0)
  })

  test('returns null when nothing looks like an MRZ', () => {
    expect(parseMrzText('HELLO\nWORLD', mrzParse)).toBeNull()
  })

  test('the builders produce MRZs the parser accepts as valid', () => {
    const card = td1({
      issuer: 'BGR',
      number: 'AB1234567',
      birth: '050315',
      sex: 'F',
      expiry: '310101',
      nationality: 'BGR',
      optional2: egn(2005, 3, 15),
      name: 'PETROVA<<MARIA<IVANOVA',
    })
    expect(readOrFail(gbPassport({ birth: '050315' })).valid).toBe(true)
    expect(readOrFail(card).valid).toBe(true)
  })

  test('a TD1 document number longer than 9 characters (overflow) is read in full', () => {
    const card = td1({
      issuer: 'NLD',
      number: 'ABCDEFGHIJKLMNOPQRSTUV',
      birth: '850801',
      sex: 'M',
      expiry: '310101',
      nationality: 'NLD',
      name: 'DE<VRIES<<JAN',
    })
    const r = readOrFail(card)
    expect(r.valid).toBe(true)
    expect(r.documentNumber).toBe('ABCDEFGHIJKLMNOPQRSTUV')
  })
})

describe('parseMrzText: sex and personal number', () => {
  test('a TD3 with sex X is accepted: no check digit covers sex', () => {
    // mrz 5.0.2 reports any sex other than M, F or < as an invalid "sex" field with fields.sex === null
    const r = readOrFail(gbPassport({ sex: 'X' }))
    expect(r.valid).toBe(true)
    expect(r.invalidFields).toEqual([])
    expect(r.fields.sex).toBeNull()
  })

  test('an unreadable sex does not hide a failed check digit', () => {
    const [line1, line2] = gbPassport({ sex: 'X' })
    const r = readOrFail([line1, bumpDigit(line2, 19)])
    expect(r.valid).toBe(false)
    expect(r.invalidFields).toContain('birthDateCheckDigit')
  })

  test('a TD3 personal number with its own valid check digit is marked as checked', () => {
    const r = readOrFail(
      gbPassport({ issuer: 'NLD', nationality: 'NLD', personal: 'AB1234567' }),
    )
    expect(r.personalNumberCheckOk).toBe(true)
    expect(r.fields.personalNumber).toBe('AB1234567')
  })

  test('a TD3 personal number with a wrong check digit is not marked as checked', () => {
    const [line1, line2] = gbPassport({
      issuer: 'NLD',
      nationality: 'NLD',
      personal: 'AB1234567',
    })
    const r = readOrFail([line1, bumpDigit(line2, 42)])
    expect(r.personalNumberCheckOk).toBe(false)
  })
})

describe('parseMrzText: name line repairs', () => {
  test('a repaired name line is accepted but flagged, because no check digit covers names', () => {
    const card = td1({
      issuer: 'BGR',
      number: 'AB1234567',
      birth: '850801',
      sex: 'F',
      expiry: '310101',
      nationality: 'BGR',
      optional2: egn(1985, 8, 1),
      name: 'PETROVA<<MARIA<IVANOVA',
    })
    const r = readOrFail([card[0], card[1], card[2].slice(0, 29)])
    expect(r.valid).toBe(true)
    expect(r.nameLineRepaired).toBe(true)
  })

  test('a full-length name line ending in a letter is flagged as possibly truncated', () => {
    const card = td1({
      issuer: 'BGR',
      number: 'AB1234567',
      birth: '850801',
      sex: 'F',
      expiry: '310101',
      nationality: 'BGR',
      optional2: egn(1985, 8, 1),
      name: 'KONSTANTINOVA<<ALEKSANDRINAMAR',
    })
    const r = readOrFail(card)
    expect(r.nameMayBeTruncated).toBe(true)
    expect(r.nameLineRepaired).toBe(false)
  })

  test('a stray character at the start of a data line is removed so the check digits pass', () => {
    const [line1, line2] = gbPassport()
    expect(readOrFail([line1, `K${line2}`]).valid).toBe(true)
  })

  test('a stray character before every code line is cut from the name line too, as the check digits show for the others', () => {
    const r = readOrFail(petrovCard().map((line) => `I${line}`))
    expect(r.valid).toBe(true)
    expect(r.fields.lastName).toBe('PETROV')
    expect(r.fields.firstName).toBe('STOYAN HRISTOV')
  })

  test('a name line one filler too long loses the filler, even when a stray character before the other lines was cut', () => {
    const card = petrovCard()
    const r = readOrFail([`I${card[0]}`, `I${card[1]}`, `${card[2]}<`])
    expect(r.valid).toBe(true)
    expect(r.fields.lastName).toBe('PETROV')
    expect(r.fields.firstName).toBe('STOYAN HRISTOV')
  })

  test('a name line one filler too long, with the other lines intact, loses the filler', () => {
    const card = petrovCard()
    const r = readOrFail([card[0], card[1], `${card[2]}<`])
    expect(r.fields.lastName).toBe('PETROV')
    expect(r.fields.firstName).toBe('STOYAN HRISTOV')
  })
})

describe('parseMrzText: French ID cards', () => {
  test('junk 36-character lines are not read as a French ID card unless they start with IDFRA', () => {
    // A TD1 strip whose lines picked up six background characters: a real-phone failure in the spike
    const junk = [`${BG_ID_2024[0]}123456`, `${BG_ID_2024[1]}KX<<1M`]
    expect(read(junk)?.format).not.toBe('FRENCH_NATIONAL_ID')
  })

  test('a real French ID card (IDFRA, 2 × 36) is still recognised', () => {
    const french = [
      'IDFRADUPONT<<<<<<<<<<<<<<<<<<<<<<<<<',
      '8806923102858CORINNE<<<<<<6512068F4',
    ]
    expect(read(french)?.format).toBe('FRENCH_NATIONAL_ID')
  })
})

describe('parseMrzText: result shape', () => {
  test('returns exactly a frozen ParsedMrz: the raw code lines never leave the parser', () => {
    const r = readOrFail(BG_ID_2024)
    expect(Object.keys(r).sort()).toEqual([
      'documentNumber',
      'fields',
      'format',
      'invalidFields',
      'nameLineRepaired',
      'nameMayBeTruncated',
      'personalNumberCheckOk',
      'valid',
    ])
    expect(Object.isFrozen(r)).toBe(true)
    expect(Object.isFrozen(r.fields)).toBe(true)
    expect(Object.isFrozen(r.invalidFields)).toBe(true)
  })

  test('a parser that throws for every window gives null, not an error', () => {
    const throwing: MrzParse = () => {
      throw new Error('unsupported format')
    }
    expect(parseMrzText(BG_ID_2024.join('\n'), throwing)).toBeNull()
  })
})

describe('reading the individual fields', () => {
  test('marks a name corrected by the parser even when its length was exact', () => {
    const [card, data, name] = petrovCard()
    const result = readOrFail([card, data, name.replace('O', '0')])
    expect(result.fields.lastName).toBe('PETROV')
    expect(result.nameLineRepaired).toBe(true)
  })

  test('recovers a numeric Bulgarian personal number on an ID card and passport', () => {
    const [card, data, name] = petrovCard()
    const digits = egn(1990, 1, 15)
    const damaged = digits.replace('0', 'O')
    const result = readOrFail([card, data.replace(digits, damaged), name])
    expect(result.valid).toBe(true)
    expect(result.fields.optional2).toBe(digits)

    const personal = egn(2005, 3, 15)
    const [page, line] = gbPassport({
      issuer: 'BGR',
      nationality: 'BGR',
      birth: '050315',
      personal,
    })
    const scan = readOrFail([
      page,
      line.replace(personal, personal.replace('0', 'O')),
    ])
    expect(scan.valid).toBe(true)
    expect(scan.personalNumberCheckOk).toBe(true)
    expect(scan.fields.personalNumber).toBe(personal)
  })

  test('does not guess when the birthday, issuer, ЕГН checksum or composite check disagrees', () => {
    const good = egn(1985, 3, 15)
    const bad = bumpDigit(good, 9)
    for (const [personal, issuer, birth] of [
      [good, 'BGR', '860315'],
      [good, 'GBR', '850315'],
      [bad, 'BGR', '850315'],
    ] as const) {
      const [page, line] = gbPassport({
        issuer,
        nationality: 'BGR',
        birth,
        personal,
      })
      expect(
        readOrFail([page, line.replace(personal, personal.replace('0', 'O'))])
          .valid,
      ).toBe(false)
    }
    const [page, line] = gbPassport({
      issuer: 'BGR',
      nationality: 'BGR',
      personal: good,
    })
    expect(
      readOrFail([
        page,
        bumpDigit(line, 43).replace(good, good.replace('0', 'O')),
      ]).valid,
    ).toBe(false)
  })
})
