import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  cleanOcrText,
  findMrzCandidates,
  parseMrzText,
  egnIsValid,
  toEstiFields,
  citizenshipGroup,
} from '../src/pipeline.js'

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

test('cleanOcrText uppercases, strips spaces and maps look-alikes of <', () => {
  assert.deepEqual(cleanOcrText('idbgr aa0000 «<‹(\n\n  x '), ['IDBGRAA0000<<<<', 'X'])
})

test('findMrzCandidates finds a TD1 block among noise lines', () => {
  const lines = ['REPUBLIC OF BULGARIA', ...BG_ID_2024, 'NOISE']
  const found = findMrzCandidates(lines)
  assert.ok(found.some((c) => c.format === 'TD1' && c.lines.join('') === BG_ID_2024.join('')))
})

test('findMrzCandidates repairs lines that are one character too short or long', () => {
  const damaged = [BG_ID_2024[0].slice(0, 29), BG_ID_2024[1], BG_ID_2024[2] + '<']
  const found = findMrzCandidates(damaged)
  assert.ok(found.some((c) => c.format === 'TD1' && c.lines.every((l) => l.length === 30)))
})

test('parseMrzText returns a valid TD1 result for the Bulgarian ID card specimen', () => {
  const r = parseMrzText(BG_ID_2024.join('\n'))
  assert.equal(r.valid, true)
  assert.equal(r.format, 'TD1')
  assert.equal(r.fields.documentNumber, 'AA0000000')
  assert.equal(r.fields.optional2, '9508010133')
})

test('parseMrzText returns a valid TD3 result for the Bulgarian passport specimen', () => {
  const r = parseMrzText(['NOISE LINE', ...BG_PASSPORT].join('\n'))
  assert.equal(r.valid, true)
  assert.equal(r.format, 'TD3')
  assert.equal(r.fields.personalNumber, '8508010133')
})

test('parseMrzText autocorrects an O read instead of 0 in a numeric field', () => {
  const ocr = [BG_ID_2024[0], BG_ID_2024[1].replace('9508015', '95O8015'), BG_ID_2024[2]]
  const r = parseMrzText(ocr.join('\n'))
  assert.equal(r.valid, true)
})

test('parseMrzText reports invalid when a check digit fails', () => {
  const ocr = [BG_ID_2024[0], BG_ID_2024[1].replace('9508015', '9508025'), BG_ID_2024[2]]
  const r = parseMrzText(ocr.join('\n'))
  assert.equal(r.valid, false)
  assert.ok(r.invalidFields.length > 0)
})

test('parseMrzText returns null when nothing looks like an MRZ', () => {
  assert.equal(parseMrzText('HELLO\nWORLD'), null)
})

test('egnIsValid checks the ЕГН checksum', () => {
  assert.equal(egnIsValid('7501010010'), true)
  assert.equal(egnIsValid('7501010011'), false)
  assert.equal(egnIsValid('12345'), false)
})

test('toEstiFields maps a Bulgarian ID card: ICA, BG, ЕГН, Cyrillic names required', () => {
  const r = parseMrzText(BG_ID_2024.join('\n'))
  const e = toEstiFields(r, { today: '2026-11-22' })
  assert.equal(e.IdentityDocumentTypeCode, 'ICA')
  assert.equal(e.IdentityDocumentCountryCode, 'BG')
  assert.equal(e.IdentityDocumentNumber, 'AA0000000')
  assert.equal(e.IdentityNumber, '9508010133')
  assert.equal(e.BirthDate, '01.08.1995')
  assert.equal(e.GenderTypeCode, 'F')
  assert.equal(e.citizenship, 'BGR')
  assert.equal(e.needsCyrillicNames, true)
  assert.equal(e.latinLastName, 'IVANOVA')
})

test('toEstiFields maps a passport: PAS and personal number as ЕГН for Bulgarians', () => {
  const r = parseMrzText(BG_PASSPORT.join('\n'))
  const e = toEstiFields(r, { today: '2026-11-22' })
  assert.equal(e.IdentityDocumentTypeCode, 'PAS')
  assert.equal(e.IdentityNumber, '8508010133')
  assert.equal(e.BirthDate, '01.08.1985')
})

test('toEstiFields maps a foreigner (German passport): Latin names prefilled, no ЕГН, country D -> DE', () => {
  // German passport specimen: Germany is "D" in the MRZ, not "DEU"
  const td3 = [
    'P<D<<MUSTERMANN<<ERIKA<<<<<<<<<<<<<<<<<<<<<<',
    'C01X00T478D<<6408125F2702283<<<<<<<<<<<<<<<4',
  ]
  const r = parseMrzText(td3.join('\n'))
  assert.equal(r.valid, true)
  const e = toEstiFields(r, { today: '2026-11-22' })
  assert.equal(e.IdentityDocumentCountryCode, 'DE')
  assert.equal(e.IdentityNumber, '')
  assert.equal(e.needsCyrillicNames, false)
  assert.equal(e.FirstName, 'ERIKA')
  assert.equal(e.LastName, 'MUSTERMANN')
  assert.equal(e.BirthDate, '12.08.1964')
})

// ---- Review fixes (2026-11-22) ----
import { td1, td3, egn } from './mrz-builders.mjs'

const TODAY = { today: '2026-11-22' }
const warningsOf = (lines) => toEstiFields(parseMrzText(lines.join('\n')), TODAY).warnings.join(' | ')

test('builders produce MRZs the parser accepts as valid', () => {
  const passport = td3({ issuer: 'GBR', name: 'SMITH<<JOHN', number: '123456789', nationality: 'GBR', birth: '050315', sex: 'M', expiry: '300101' })
  const card = td1({ issuer: 'BGR', number: 'AB1234567', birth: '050315', sex: 'F', expiry: '310101', nationality: 'BGR', optional2: egn(2005, 3, 15), name: 'PETROVA<<MARIA<IVANOVA' })
  assert.equal(parseMrzText(passport.join('\n')).valid, true)
  assert.equal(parseMrzText(card.join('\n')).valid, true)
})

test('a repaired name line is accepted but flagged, because no check digit covers names', () => {
  const card = td1({ issuer: 'BGR', number: 'AB1234567', birth: '850801', sex: 'F', expiry: '310101', nationality: 'BGR', optional2: egn(1985, 8, 1), name: 'PETROVA<<MARIA<IVANOVA' })
  const damaged = [card[0], card[1], card[2].slice(0, 29)]
  const result = parseMrzText(damaged.join('\n'))
  assert.equal(result.valid, true)
  assert.match(warningsOf(damaged), /name/i)
})

test('a full-length name line ending in a letter is flagged as possibly truncated', () => {
  const card = td1({ issuer: 'BGR', number: 'AB1234567', birth: '850801', sex: 'F', expiry: '310101', nationality: 'BGR', optional2: egn(1985, 8, 1), name: 'KONSTANTINOVA<<ALEKSANDRINAMAR' })
  assert.match(warningsOf(card), /shortened/i)
})

test('a stray character at the start of a data line is removed so the check digits pass', () => {
  const passport = td3({ issuer: 'GBR', name: 'SMITH<<JOHN', number: '123456789', nationality: 'GBR', birth: '850315', sex: 'M', expiry: '300101' })
  const result = parseMrzText([passport[0], 'K' + passport[1]].join('\n'))
  assert.equal(result.valid, true)
})

test('a stray character before every code line is cut from the name line too, as the check digits show for the others', () => {
  const card = td1({ issuer: 'BGR', number: 'AB1234567', birth: '900115', sex: 'M', expiry: '340520', nationality: 'BGR', optional2: egn(1990, 1, 15), name: 'PETROV<<STOYAN<HRISTOV' })
  const result = parseMrzText(card.map((line) => `I${line}`).join('\n'))
  assert.equal(result.valid, true)
  assert.equal(result.fields.lastName, 'PETROV')
  assert.equal(result.fields.firstName, 'STOYAN HRISTOV')
})

test('a name line one filler too long loses the filler, even when a stray character before the other lines was cut', () => {
  const card = td1({ issuer: 'BGR', number: 'AB1234567', birth: '900115', sex: 'M', expiry: '340520', nationality: 'BGR', optional2: egn(1990, 1, 15), name: 'PETROV<<STOYAN<HRISTOV' })
  const result = parseMrzText([`I${card[0]}`, `I${card[1]}`, `${card[2]}<`].join('\n'))
  assert.equal(result.valid, true)
  assert.equal(result.fields.lastName, 'PETROV')
  assert.equal(result.fields.firstName, 'STOYAN HRISTOV')
})

test('a name line one filler too long, with the other lines intact, loses the filler', () => {
  const card = td1({ issuer: 'BGR', number: 'AB1234567', birth: '900115', sex: 'M', expiry: '340520', nationality: 'BGR', optional2: egn(1990, 1, 15), name: 'PETROV<<STOYAN<HRISTOV' })
  const result = parseMrzText([card[0], card[1], `${card[2]}<`].join('\n'))
  assert.equal(result.fields.lastName, 'PETROV')
  assert.equal(result.fields.firstName, 'STOYAN HRISTOV')
})

test('Bulgarian born in the 2000s: century from the ЕГН (month + 40)', () => {
  const card = td1({ issuer: 'BGR', number: 'AB1234567', birth: '050315', sex: 'F', expiry: '310101', nationality: 'BGR', optional2: egn(2005, 3, 15), name: 'PETROVA<<MARIA' })
  const e = toEstiFields(parseMrzText(card.join('\n')), TODAY)
  assert.equal(e.BirthDate, '15.03.2005')
  assert.equal(e.egnChecksumOk, true)
})

test('an ЕГН that fails its checksum is not used for the century and is flagged', () => {
  const good = egn(1985, 8, 1)
  const bad = good.slice(0, 9) + String((Number(good[9]) + 1) % 10)
  const card = td1({ issuer: 'BGR', number: 'AB1234567', birth: '850801', sex: 'F', expiry: '310101', nationality: 'BGR', optional2: bad, name: 'PETROVA<<MARIA' })
  const e = toEstiFields(parseMrzText(card.join('\n')), TODAY)
  assert.equal(e.BirthDate, '01.08.1985')
  assert.equal(e.egnChecksumOk, false)
  assert.match(e.warnings.join(' '), /ЕГН/)
})

test('a Bulgarian document without a readable ЕГН asks the guest to type it', () => {
  const card = td1({ issuer: 'BGR', number: 'AB1234567', birth: '850801', sex: 'F', expiry: '310101', nationality: 'BGR', optional2: '', name: 'PETROVA<<MARIA' })
  assert.match(warningsOf(card), /ЕГН/)
})

test('a foreigner born in 2005 gets the 2000s century', () => {
  const passport = td3({ issuer: 'GBR', name: 'SMITH<<JOHN', number: '123456789', nationality: 'GBR', birth: '050315', sex: 'M', expiry: '300101' })
  assert.equal(toEstiFields(parseMrzText(passport.join('\n')), TODAY).BirthDate, '15.03.2005')
})

// Changed in the verification fixes: this test used to expect a birth-year warning here, but moving a
// two-digit year back to the 1900s is the normal case for adults and the guest confirms the date anyway.
test('a birth date that would lie in the future moves back 100 years without a warning', () => {
  const passport = td3({ issuer: 'GBR', name: 'SMITH<<JOHN', number: '123456789', nationality: 'GBR', birth: '261201', sex: 'M', expiry: '300101' })
  const e = toEstiFields(parseMrzText(passport.join('\n')), TODAY)
  assert.equal(e.BirthDate, '01.12.1926')
  assert.doesNotMatch(e.warnings.join(' '), /birth/i)
})

test('an incomplete birth date (unknown parts as <) asks the guest', () => {
  const passport = td3({ issuer: 'GBR', name: 'SMITH<<JOHN', number: '123456789', nationality: 'GBR', birth: '85<<<<', sex: 'M', expiry: '300101' })
  const e = toEstiFields(parseMrzText(passport.join('\n')), TODAY)
  assert.equal(e.BirthDate, '')
  assert.match(e.warnings.join(' '), /birth/i)
})

test('a residence permit maps to ICA but is flagged for review', () => {
  const card = td1({ code: 'IR', issuer: 'BGR', number: 'AB1234567', birth: '850801', sex: 'M', expiry: '310101', nationality: 'UKR', name: 'SHEVCHENKO<<TARAS' })
  const e = toEstiFields(parseMrzText(card.join('\n')), TODAY)
  assert.equal(e.IdentityDocumentTypeCode, 'ICA')
  assert.match(e.warnings.join(' '), /residence/i)
})

test('junk 36-character lines are not read as a French ID card unless they start with IDFRA', () => {
  // A TD1 strip whose lines picked up six background characters: the user's real-phone failure
  const junk = [BG_ID_2024[0] + '123456', BG_ID_2024[1] + 'KX<<1M']
  const r = parseMrzText(junk.join('\n'))
  assert.notEqual(r?.format, 'FRENCH_NATIONAL_ID')
})

test('a real French ID card (IDFRA, 2 × 36) is still recognised', () => {
  const french = ['IDFRADUPONT<<<<<<<<<<<<<<<<<<<<<<<<<', '8806923102858CORINNE<<<<<<6512068F4']
  assert.equal(parseMrzText(french.join('\n'))?.format, 'FRENCH_NATIONAL_ID')
})

// ---- Verification fixes (2026-11-22) ----
const esti = (lines) => toEstiFields(parseMrzText(lines.join('\n')), TODAY)
const gbPassport = (overrides = {}) =>
  td3({ issuer: 'GBR', name: 'SMITH<<JOHN', number: '123456789', nationality: 'GBR', birth: '850315', sex: 'M', expiry: '300101', ...overrides })

test('a foreign adult born in the 1900s gets no birth-year warning', () => {
  const e = esti(gbPassport({ birth: '850315' }))
  assert.equal(e.BirthDate, '15.03.1985')
  assert.doesNotMatch(e.warnings.join(' '), /birth/i)
})

test('an impossible age (over 120, from an 1800s ЕГН) is still flagged', () => {
  const card = td1({ issuer: 'BGR', number: 'AB1234567', birth: '900501', sex: 'M', expiry: '310101', nationality: 'BGR', optional2: egn(1890, 5, 1), name: 'PETROV<<IVAN' })
  const e = esti(card)
  assert.equal(e.BirthDate, '01.05.1890')
  assert.match(e.warnings.join(' '), /over 120/)
})

test('a TD3 with sex X is accepted: sex unspecified and the guest is asked', () => {
  // mrz 5.0.2 reports any sex other than M, F or < as an invalid "sex" field with fields.sex === null
  const passport = gbPassport({ sex: 'X' })
  const r = parseMrzText(passport.join('\n'))
  assert.equal(r.valid, true)
  assert.deepEqual(r.invalidFields, [])
  const e = toEstiFields(r, TODAY)
  assert.equal(e.GenderTypeCode, '')
  assert.match(e.warnings.join(' '), /sex.*ask the guest/i)
  assert.doesNotMatch(e.warnings.join(' '), /retake/i)
})

test('an unreadable sex does not hide a failed check digit', () => {
  const passport = gbPassport({ sex: 'X' })
  const damaged = [passport[0], passport[1].slice(0, 19) + String((Number(passport[1][19]) + 1) % 10) + passport[1].slice(20)]
  const r = parseMrzText(damaged.join('\n'))
  assert.equal(r.valid, false)
  assert.ok(r.invalidFields.includes('birthDateCheckDigit'))
})

test('stateless, refugee, unspecified, UN and EU codes are not reported as a citizenship', () => {
  for (const code of ['XXA', 'XXB', 'XXC', 'XXX', 'UNO', 'UNA', 'UNK', 'EUE']) {
    const e = esti(gbPassport({ issuer: 'NLD', nationality: code }))
    assert.equal(e.citizenship, '', code)
    assert.equal(e.nationalityCode, code)
    assert.match(e.warnings.join(' | '), /Citizenship is not in the document: ask the guest/, code)
    assert.doesNotMatch(e.warnings.join(' | '), /British/, code)
  }
})

test('British non-citizen codes are not a citizenship and say the guest may be a British national', () => {
  for (const code of ['GBD', 'GBN', 'GBO', 'GBS', 'GBP']) {
    const e = esti(gbPassport({ nationality: code }))
    assert.equal(e.citizenship, '', code)
    assert.equal(e.nationalityCode, code)
    assert.match(e.warnings.join(' | '), /Citizenship is not in the document: ask the guest/, code)
    assert.match(e.warnings.join(' | '), /British national without/, code)
  }
})

test('a normal citizenship is kept as is, with the raw code alongside', () => {
  const e = esti(gbPassport())
  assert.equal(e.citizenship, 'GBR')
  assert.equal(e.nationalityCode, 'GBR')
  assert.doesNotMatch(e.warnings.join(' | '), /Citizenship/)
})

test('the German MRZ code D is normalised to DEU for citizenship', () => {
  const e = esti(['P<D<<MUSTERMANN<<ERIKA<<<<<<<<<<<<<<<<<<<<<<', 'C01X00T478D<<6408125F2702283<<<<<<<<<<<<<<<4'])
  assert.equal(e.citizenship, 'DEU')
  assert.equal(e.nationalityCode, 'D')
})

test('a mononym (last name only) warns that ЕСТИ needs both a first and a last name', () => {
  const e = esti(gbPassport({ issuer: 'IDN', nationality: 'IDN', name: 'SUKARNO' }))
  assert.equal(e.latinLastName, 'SUKARNO')
  assert.equal(e.FirstName, '')
  assert.match(e.warnings.join(' | '), /Only one name in the document: ЕСТИ needs both a first and a last name — check with the guest/)
})

test('a name with given names has no mononym warning', () => {
  assert.doesNotMatch(esti(gbPassport()).warnings.join(' | '), /Only one name/)
})

const EU_27 = ['AUT', 'BEL', 'HRV', 'CYP', 'CZE', 'DNK', 'EST', 'FIN', 'FRA', 'DEU', 'GRC', 'HUN', 'IRL', 'ITA', 'LVA', 'LTU', 'LUX', 'MLT', 'NLD', 'POL', 'PRT', 'ROU', 'SVK', 'SVN', 'ESP', 'SWE']
const OECD_38 = ['AUS', 'AUT', 'BEL', 'CAN', 'CHL', 'COL', 'CRI', 'CZE', 'DNK', 'EST', 'FIN', 'FRA', 'DEU', 'GRC', 'HUN', 'ISL', 'IRL', 'ISR', 'ITA', 'JPN', 'KOR', 'LVA', 'LTU', 'LUX', 'MEX', 'NLD', 'NZL', 'NOR', 'POL', 'PRT', 'SVK', 'SVN', 'ESP', 'SWE', 'CHE', 'TUR', 'GBR', 'USA']

test('citizenshipGroup: Bulgaria first, then EU-27 + EEA + Switzerland, including the German D', () => {
  assert.equal(citizenshipGroup('BGR'), 'BG')
  assert.equal(EU_27.length + 1, 27)
  for (const code of [...EU_27, 'ISL', 'LIE', 'NOR', 'CHE', 'D']) assert.equal(citizenshipGroup(code), 'EU_EEA_CH', code)
})

test('citizenshipGroup: the 38 OECD members outside the EU/EEA/CH are OECD', () => {
  assert.equal(OECD_38.length, 38)
  const european = new Set([...EU_27, 'ISL', 'LIE', 'NOR', 'CHE'])
  for (const code of OECD_38) assert.equal(citizenshipGroup(code), european.has(code) ? 'EU_EEA_CH' : 'OECD', code)
})

test('citizenshipGroup: other known countries are OTHER; empty, non-citizenship and unknown codes are UNKNOWN', () => {
  for (const code of ['UKR', 'CHN', 'BRA', 'SRB']) assert.equal(citizenshipGroup(code), 'OTHER', code)
  for (const code of ['', null, undefined, 'XXA', 'GBN', 'ZZZ']) assert.equal(citizenshipGroup(code), 'UNKNOWN', String(code))
})

test('toEstiFields returns the citizenship group and whether the document issue date is required', () => {
  const pick = (e) => [e.citizenshipGroup, e.issueDateRequired]
  assert.deepEqual(pick(esti(BG_ID_2024)), ['BG', true])
  assert.deepEqual(pick(esti(gbPassport({ issuer: 'FRA', nationality: 'FRA' }))), ['EU_EEA_CH', true])
  assert.deepEqual(pick(esti(gbPassport())), ['OECD', true])
  assert.deepEqual(pick(esti(gbPassport({ issuer: 'UKR', nationality: 'UKR' }))), ['OTHER', false])
  assert.deepEqual(pick(esti(gbPassport({ issuer: 'NLD', nationality: 'XXA' }))), ['UNKNOWN', null])
})

test('a foreign TD3 personal number with a valid check digit is returned separately, never as IdentityNumber', () => {
  const e = esti(gbPassport({ issuer: 'NLD', nationality: 'NLD', personal: 'AB1234567' }))
  assert.equal(e.foreignPersonalNumber, 'AB1234567')
  assert.equal(e.IdentityNumber, '')
})

test('a foreign TD3 personal number with a wrong check digit is not returned', () => {
  const passport = gbPassport({ issuer: 'NLD', nationality: 'NLD', personal: 'AB1234567' })
  const wrong = String((Number(passport[1][42]) + 1) % 10)
  const e = esti([passport[0], passport[1].slice(0, 42) + wrong + passport[1][43]])
  assert.equal(e.foreignPersonalNumber, '')
  assert.equal(e.IdentityNumber, '')
})

test('a foreign TD1 never yields a personal number from its optional data', () => {
  const card = td1({ issuer: 'NLD', number: 'AB1234567', birth: '850801', sex: 'M', expiry: '310101', nationality: 'NLD', optional2: '1234567890', name: 'DE<VRIES<<JAN' })
  const e = esti(card)
  assert.equal(e.foreignPersonalNumber, '')
  assert.equal(e.IdentityNumber, '')
})

test('a Bulgarian TD3 keeps the ЕГН in IdentityNumber and has no foreign personal number', () => {
  const e = esti(BG_PASSPORT)
  assert.equal(e.IdentityNumber, '8508010133')
  assert.equal(e.foreignPersonalNumber, '')
})

test('a document number longer than 20 characters (TD1 overflow) is flagged for the ЕСТИ limit', () => {
  const card = td1({ issuer: 'NLD', number: 'ABCDEFGHIJKLMNOPQRSTUV', birth: '850801', sex: 'M', expiry: '310101', nationality: 'NLD', name: 'DE<VRIES<<JAN' })
  const r = parseMrzText(card.join('\n'))
  assert.equal(r.valid, true)
  const e = toEstiFields(r, TODAY)
  assert.equal(e.IdentityDocumentNumber, 'ABCDEFGHIJKLMNOPQRSTUV')
  assert.match(e.warnings.join(' | '), /longer than 20 characters/)
})

test('a 20-character document number is not flagged', () => {
  const card = td1({ issuer: 'NLD', number: 'ABCDEFGHIJKLMNOPQRST', birth: '850801', sex: 'M', expiry: '310101', nationality: 'NLD', name: 'DE<VRIES<<JAN' })
  const e = esti(card)
  assert.equal(e.IdentityDocumentNumber, 'ABCDEFGHIJKLMNOPQRST')
  assert.doesNotMatch(e.warnings.join(' | '), /longer than 20/)
})

test('toEstiFields keeps every earlier field and stays frozen', () => {
  const e = esti(BG_ID_2024)
  const earlier = ['citizenship', 'needsCyrillicNames', 'FirstName', 'MiddleName', 'LastName', 'latinFirstName', 'latinMiddleName',
    'latinLastName', 'BirthDate', 'GenderTypeCode', 'IdentityDocumentTypeCode', 'IdentityDocumentNumber',
    'IdentityDocumentCountryCode', 'IdentityNumber', 'egnChecksumOk', 'warnings']
  for (const key of earlier) assert.ok(Object.hasOwn(e, key), key)
  assert.ok(Object.isFrozen(e))
  assert.ok(Object.isFrozen(e.warnings))
})

// ---- Date of issue (2026-11-22 integration) ----

test('issueDateContext gives the birth and expiry dates as ISO dates for the issue-date check', async () => {
  const { issueDateContext } = await import('../src/pipeline.js')
  const result = parseMrzText(BG_PASSPORT.join('\n'))
  const context = issueDateContext(result, toEstiFields(result, TODAY), TODAY.today)
  assert.deepEqual(context, { birthDate: '1985-08-01', expiryDate: '2015-03-20', today: '2026-11-22', expiryPrinted: true })
  assert.ok(Object.isFrozen(context))
})

test('issueDateContext marks the expiry date as printed beside the code lines on a passport page only', async () => {
  const { issueDateContext } = await import('../src/pipeline.js')
  const contextOf = (lines) => {
    const result = parseMrzText(lines.join('\n'))
    return issueDateContext(result, toEstiFields(result, TODAY), TODAY.today)
  }
  assert.equal(contextOf(BG_PASSPORT).expiryPrinted, true)
  assert.equal(contextOf(BG_ID_2024).expiryPrinted, false)
})

test('issueDateContext leaves out dates the MRZ does not give in full', async () => {
  const { issueDateContext } = await import('../src/pipeline.js')
  const passport = td3({ issuer: 'GBR', name: 'SMITH<<JOHN', number: '123456789', nationality: 'GBR', birth: '85<<<<', sex: 'M', expiry: '300101' })
  const result = parseMrzText(passport.join('\n'))
  const context = issueDateContext(result, toEstiFields(result, TODAY), TODAY.today)
  assert.deepEqual(context, { birthDate: '', expiryDate: '2030-01-01', today: '2026-11-22', expiryPrinted: true })
})

test('issueDateContext puts an expiry more than 50 years ahead in the last century', async () => {
  const { issueDateContext } = await import('../src/pipeline.js')
  const passport = td3({ issuer: 'GBR', name: 'SMITH<<JOHN', number: '123456789', nationality: 'GBR', birth: '650315', sex: 'M', expiry: '991231' })
  const result = parseMrzText(passport.join('\n'))
  assert.equal(issueDateContext(result, toEstiFields(result, TODAY), TODAY.today).expiryDate, '1999-12-31')
})

test('issueDateContext gives no expiry date when the check digits did not verify the MRZ', async () => {
  const { issueDateContext } = await import('../src/pipeline.js')
  const passport = td3({ issuer: 'GBR', name: 'SMITH<<JOHN', number: '123456789', nationality: 'GBR', birth: '850315', sex: 'M', expiry: '300101' })
  const broken = [passport[0], passport[1].slice(0, 27) + String((Number(passport[1][27]) + 1) % 10) + passport[1].slice(28)]
  const result = parseMrzText(broken.join('\n'))
  assert.equal(result.valid, false)
  assert.equal(issueDateContext(result, toEstiFields(result, TODAY), TODAY.today).expiryDate, '')
})

test('issueDateMode reads the issue date when the citizenship requires it or is unknown', async () => {
  const { issueDateMode } = await import('../src/pipeline.js')
  const modeOf = (lines) => {
    const result = parseMrzText(lines.join('\n'))
    return issueDateMode(result, toEstiFields(result, TODAY))
  }
  assert.equal(modeOf(BG_ID_2024), 'read')
  assert.equal(modeOf(td3({ issuer: 'USA', name: 'DOE<<JANE', number: '123456789', nationality: 'USA', birth: '850315', sex: 'F', expiry: '300101' })), 'read')
  assert.equal(modeOf(td3({ issuer: 'NLD', name: 'DOE<<JANE', number: '123456789', nationality: 'XXA', birth: '850315', sex: 'F', expiry: '300101' })), 'read')
})

test('issueDateMode skips the read for a citizenship that does not need the issue date', async () => {
  const { issueDateMode } = await import('../src/pipeline.js')
  const passport = td3({ issuer: 'UKR', name: 'SHEVCHENKO<<TARAS', number: 'FA1234567', nationality: 'UKR', birth: '850315', sex: 'M', expiry: '300101' })
  const result = parseMrzText(passport.join('\n'))
  assert.equal(issueDateMode(result, toEstiFields(result, TODAY)), 'notRequired')
})

test('issueDateMode skips the read when the check digits failed, since the expiry date is not trustworthy', async () => {
  const { issueDateMode } = await import('../src/pipeline.js')
  const passport = td3({ issuer: 'GBR', name: 'SMITH<<JOHN', number: '123456789', nationality: 'GBR', birth: '850315', sex: 'M', expiry: '300101' })
  const broken = [passport[0], passport[1].slice(0, 27) + String((Number(passport[1][27]) + 1) % 10) + passport[1].slice(28)]
  const result = parseMrzText(broken.join('\n'))
  assert.equal(issueDateMode(result, toEstiFields(result, TODAY)), 'skipped')
})

// ---- Review fixes L1-L3 (2026-11-22) ----

test('only a code that is a known country is a citizenship: organisation, Kosovo and unknown codes ask the guest', () => {
  for (const code of ['XBA', 'XIM', 'XCC', 'XCO', 'XEC', 'XPO', 'XOM', 'RKS']) {
    const e = esti(gbPassport({ issuer: 'NLD', nationality: code }))
    assert.equal(e.citizenship, '', code)
    assert.equal(e.nationalityCode, code)
    assert.equal(e.citizenshipGroup, 'UNKNOWN', code)
    assert.equal(e.issueDateRequired, null, code)
    assert.match(e.warnings.join(' | '), /Citizenship code is not a known country: ask the guest/, code)
  }
})

test('the allowlist keeps every known country, the German D and the British citizen code', () => {
  for (const [code, alpha3] of [['GBR', 'GBR'], ['D', 'DEU'], ['UKR', 'UKR'], ['BGR', 'BGR'], ['ATA', 'ATA']]) {
    const e = esti(gbPassport({ issuer: 'NLD', nationality: code }))
    assert.equal(e.citizenship, alpha3, code)
    assert.doesNotMatch(e.warnings.join(' | '), /Citizenship/, code)
  }
})

test('an all-zero foreign personal number is treated as absent', () => {
  const e = esti(gbPassport({ issuer: 'NLD', nationality: 'NLD', personal: '00000000000000' }))
  assert.equal(e.foreignPersonalNumber, '')
})

test('a foreign personal number with a filler inside it is treated as absent', () => {
  const e = esti(gbPassport({ issuer: 'NLD', nationality: 'NLD', personal: 'AB<1234567' }))
  assert.equal(e.foreignPersonalNumber, '')
  const trailing = esti(gbPassport({ issuer: 'NLD', nationality: 'NLD', personal: 'AB1234567<<<' }))
  assert.equal(trailing.foreignPersonalNumber, 'AB1234567')
})

test('an all-zero ЕГН is treated as absent, so the guest types it', () => {
  const card = td1({ issuer: 'BGR', number: 'AB1234567', birth: '850801', sex: 'F', expiry: '310101', nationality: 'BGR', optional2: '0000000000', name: 'PETROVA<<MARIA' })
  const e = esti(card)
  assert.equal(e.IdentityNumber, '')
  assert.equal(e.egnChecksumOk, null)
  assert.match(e.warnings.join(' | '), /ЕГН could not be read: type it/)
})

test('an empty name line warns that the names must be typed', () => {
  const e = esti(gbPassport({ issuer: 'NLD', nationality: 'NLD', name: '' }))
  assert.equal(e.latinLastName, '')
  assert.equal(e.latinFirstName, '')
  assert.match(e.warnings.join(' | '), /No name in the code strip: type the guest's names/)
  assert.doesNotMatch(esti(gbPassport()).warnings.join(' | '), /No name in the code strip/)
})
