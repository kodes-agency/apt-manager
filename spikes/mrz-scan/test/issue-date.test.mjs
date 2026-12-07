import { test } from 'node:test'
import assert from 'node:assert/strict'
import { findDateCandidates, pickIssueDate } from '../src/issue-date.js'

const date = (day, month, year, yearDigits = 4) => ({ day, month, year, yearDigits })
const plain = (candidates) => candidates.map(({ day, month, year, yearDigits }) => ({ day, month, year, yearDigits }))

// --- findDateCandidates -------------------------------------------------------------------------------------------

test('findDateCandidates reads DD.MM.YYYY after a bilingual label', () => {
  assert.deepEqual(plain(findDateCandidates('Дата на издаване/Date of issue   01.08.2009')), [date(1, 8, 2009)])
})

test('findDateCandidates reads DD.MM.YY with a two-digit year', () => {
  assert.deepEqual(plain(findDateCandidates('Datum/Date/Date\n01.11.10\nBehörde/Authority')), [date(1, 11, 10, 2)])
})

test('findDateCandidates reads slashes, dashes, spaces and commas as separators', () => {
  assert.deepEqual(plain(findDateCandidates('17/06/2024')), [date(17, 6, 2024)])
  assert.deepEqual(plain(findDateCandidates('17-06-2024')), [date(17, 6, 2024)])
  assert.deepEqual(plain(findDateCandidates('17 06 2024')), [date(17, 6, 2024)])
  assert.deepEqual(plain(findDateCandidates('17,06,2024')), [date(17, 6, 2024)])
  assert.deepEqual(plain(findDateCandidates('20.03. 2010')), [date(20, 3, 2010)])
})

test('findDateCandidates reads every date of a passport page in order', () => {
  const text = 'Date of birth\n01.08.1985\nDate of issue\n20.03.2010 10.Дата\nDate of expiry\n20.03.2015'
  assert.deepEqual(plain(findDateCandidates(text)), [date(1, 8, 1985), date(20, 3, 2010), date(20, 3, 2015)])
})

test('findDateCandidates reads "DD MMM YYYY" and "DD MMM YY"', () => {
  assert.deepEqual(plain(findDateCandidates('Date of issue 14 MAR 2010')), [date(14, 3, 2010)])
  assert.deepEqual(plain(findDateCandidates('Date of issue 04 Dec 19')), [date(4, 12, 19, 2)])
  assert.deepEqual(plain(findDateCandidates('14-SEP-2015')), [date(14, 9, 2015)])
  assert.deepEqual(plain(findDateCandidates('9 SEPT. 2015')), [date(9, 9, 2015)])
})

test('findDateCandidates reads bilingual month names', () => {
  assert.deepEqual(plain(findDateCandidates('14 JAN/JAN 20')), [date(14, 1, 20, 2)])
  assert.deepEqual(plain(findDateCandidates('Date of issue / Date de délivrance 14 MAR /MARS 2010')), [date(14, 3, 2010)])
  assert.deepEqual(plain(findDateCandidates('23 OCT/ОКТ 2018')), [date(23, 10, 2018)])
  assert.deepEqual(plain(findDateCandidates('02 DEZ/DEC 2017')), [date(2, 12, 2017)])
})

test('findDateCandidates knows English, French, German, Spanish, Italian and Bulgarian month abbreviations', () => {
  const cases = [
    ['JANV', 1], ['FÉVR', 2], ['AVR', 4], ['MAI', 5], ['JUIN', 6], ['JUIL', 7], ['AOÛT', 8], ['DÉC', 12],
    ['MÄR', 3], ['MRZ', 3], ['OKT', 10], ['DEZ', 12],
    ['ENE', 1], ['ABR', 4], ['AGO', 8], ['DIC', 12],
    ['GEN', 1], ['MAG', 5], ['GIU', 6], ['LUG', 7], ['SET', 9], ['OTT', 10],
    ['ЯНУ', 1], ['ФЕВ', 2], ['МАР', 3], ['АПР', 4], ['МАЙ', 5], ['ЮНИ', 6], ['ЮЛИ', 7], ['АВГ', 8], ['СЕП', 9],
    ['ОКТ', 10], ['НОЕ', 11], ['ДЕК', 12],
    ['MAY', 5], ['JUN', 6], ['JUL', 7], ['AUG', 8], ['NOV', 11], ['FEB', 2], ['APR', 4],
  ]
  for (const [name, month] of cases) {
    assert.deepEqual(plain(findDateCandidates(`12 ${name} 2016`)), [date(12, month, 2016)], name)
  }
})

test('findDateCandidates reads lower-case and full month names', () => {
  assert.deepEqual(plain(findDateCandidates('3 march 2016')), [date(3, 3, 2016)])
  assert.deepEqual(plain(findDateCandidates('21 Dezember 2016')), [date(21, 12, 2016)])
  assert.deepEqual(plain(findDateCandidates('21 декември 2016')), [date(21, 12, 2016)])
})

test('findDateCandidates repairs common OCR digit confusions inside digit groups', () => {
  assert.deepEqual(plain(findDateCandidates('I7.O6.2O24')), [date(17, 6, 2024)])
  assert.deepEqual(plain(findDateCandidates('0l.08.2OO9')), [date(1, 8, 2009)])
  assert.deepEqual(plain(findDateCandidates('2S.12.2O1B')), [date(25, 12, 2018)])
  assert.deepEqual(plain(findDateCandidates('Z0.03.2010')), [date(20, 3, 2010)])
  assert.deepEqual(plain(findDateCandidates('|4 JAN 2020')), [date(14, 1, 2020)])
  assert.deepEqual(plain(findDateCandidates('14 0CT 2020')), [date(14, 10, 2020)])
})

test('findDateCandidates finds a date glued to its label or to a stray mark', () => {
  assert.deepEqual(plain(findDateCandidates('Date of issue17.06.2024')), [date(17, 6, 2024)])
  assert.deepEqual(plain(findDateCandidates('|20.03.2010')), [date(20, 3, 2010)])
})

test('findDateCandidates returns nothing but valid calendar dates', () => {
  const noise = [
    '51147 KÖLN', '160 cm', 'ЕГН 8508010133', '8508018F1908011BGR8508010133<1', 'IDBGR6000000002<<<<<<<<<<<<<<<',
    '31.02.2010', '12.13.2010', '00.05.2010', '29.02.2019', '32 JAN 2010', '14 MARIA 2010', 'IS IS ISIS', 'IO.IO.ZOIO',
    'бул.КНЯГИНЯ МАРИЯ ЛУИЗА 48 ет.5 ап.26', 'RECEIPT 2026-11-22 TOTAL 45.80 EUR', '120.03.20101', '1 2 10',
    '01 11 10', '01.08.1885', '',
  ]
  for (const text of noise) assert.deepEqual(plain(findDateCandidates(text)), [], text)
  assert.deepEqual(plain(findDateCandidates('29.02.2020')), [date(29, 2, 2020)])
})

test('findDateCandidates ignores non-text input and returns frozen results', () => {
  assert.deepEqual(findDateCandidates(null), [])
  assert.deepEqual(findDateCandidates(undefined), [])
  const found = findDateCandidates('01.08.2009 and 20.03.2010')
  assert.ok(Object.isFrozen(found))
  assert.ok(found.every((candidate) => Object.isFrozen(candidate)))
  assert.deepEqual(Object.keys(found[0]).sort(), ['day', 'month', 'year', 'yearDigits'])
})


test('findDateCandidates does not take a two-digit year after a month name that runs into a word or unit', () => {
  assert.deepEqual(plain(findDateCandidates('Height 11 MAY 18 cm')), [])
  assert.deepEqual(plain(findDateCandidates('11 MAY 18cm')), [])
  assert.deepEqual(plain(findDateCandidates('11 MAY 18 kg')), [])
  // a value column next to the date (an issuing authority in capitals) is not a unit
  assert.deepEqual(plain(findDateCandidates('14 MAR /MARS 19 HMPO')), [date(14, 3, 19, 2)])
  assert.deepEqual(plain(findDateCandidates('11 MAY 18')), [date(11, 5, 18, 2)])
  assert.deepEqual(plain(findDateCandidates('11 MAY 2018 cm')), [date(11, 5, 2018)])
})

test('findDateCandidates does not start a date inside a year-first date such as 2018-05-11', () => {
  assert.deepEqual(plain(findDateCandidates('2018-05-11 12')), [])
  assert.deepEqual(plain(findDateCandidates('2018.05.11 12')), [])
  assert.deepEqual(plain(findDateCandidates('2018/05/11 12')), [])
  assert.deepEqual(plain(findDateCandidates('15.03.1985.11.05.2018')), [date(15, 3, 1985)])
  // a date after a space, a numbered field label or a stray mark still reads
  assert.deepEqual(plain(findDateCandidates('2018 05.11.2019')), [date(5, 11, 2019)])
  assert.deepEqual(plain(findDateCandidates('10. 20.03.2010')), [date(20, 3, 2010)])
  assert.deepEqual(plain(findDateCandidates('01.08.1985 20.03.2010')), [date(1, 8, 1985), date(20, 3, 2010)])
})

// --- pickIssueDate ------------------------------------------------------------------------------------------------
// pickIssueDate takes the dates found by each OCR pass, one list per pass. 'verified' needs two passes to agree.

const TODAY = '2026-11-22'
/** The same dates found by two independent passes. */
const twice = (candidates) => [candidates, candidates]
const once = (candidates) => [candidates]

test('pickIssueDate verifies the old Bulgarian ID card when two passes agree: expiry exactly 10 years after issue', () => {
  const picked = pickIssueDate(twice([date(1, 8, 2009)]), { birthDate: '1985-08-01', expiryDate: '2019-08-01', today: TODAY })
  assert.deepEqual(picked, { date: '01.08.2009', status: 'verified', warnings: [] })
})

test('pickIssueDate verifies the German ID card: two-digit year, expiry 10 years minus one day', () => {
  const picked = pickIssueDate(twice([date(1, 11, 10, 2)]), { birthDate: '1964-08-12', expiryDate: '2020-10-31', today: TODAY })
  assert.deepEqual(picked, { date: '01.11.2010', status: 'verified', warnings: [] })
})

test('pickIssueDate leaves a fitting date read by one pass only unverified ("please check")', () => {
  const picked = pickIssueDate(once([date(1, 8, 2009)]), { birthDate: '1985-08-01', expiryDate: '2019-08-01', today: TODAY })
  assert.equal(picked.status, 'unverified')
  assert.equal(picked.date, '01.08.2009')
  assert.ok(picked.warnings.some((warning) => /read only once.*check the issue date/i.test(warning)))
})

test('pickIssueDate does not count the same date twice in one pass as agreement', () => {
  const picked = pickIssueDate([[date(1, 8, 2009), date(1, 8, 9, 2)], []], { birthDate: '1985-08-01', expiryDate: '2019-08-01', today: TODAY })
  assert.equal(picked.status, 'unverified')
})

test('pickIssueDate agrees across passes that read the year with two and four digits', () => {
  const picked = pickIssueDate([[date(1, 11, 10, 2)], [date(1, 11, 2010)]], { birthDate: '1964-08-12', expiryDate: '2020-10-31', today: TODAY })
  assert.equal(picked.status, 'verified')
  assert.equal(picked.date, '01.11.2010')
})

test('pickIssueDate never verifies a single read of a misread expiry or issue year (review reproductions)', () => {
  const passport = { birthDate: '1985-03-15', expiryDate: '2028-05-10', today: TODAY }
  for (const text of ['Date of expiry 10 MAY 2020', 'Date of expiry 10.05.2023', 'Date of expiry 10.05.20', 'Date of expiry 10.05.2018']) {
    const picked = pickIssueDate(once(findDateCandidates(text)), passport)
    assert.notEqual(picked.status, 'verified', text)
  }
  const card = { birthDate: '1985-03-15', expiryDate: '2030-01-01', today: TODAY }
  for (const text of ['Date of issue 02.01.2021', 'Date of issue 02.01.2023', 'Date of issue 02.01.2026']) {
    const picked = pickIssueDate(once(findDateCandidates(text)), card)
    assert.notEqual(picked.status, 'verified', text)
  }
})

test('pickIssueDate does not verify when one pass reads the true year and another a misread one', () => {
  const card = { birthDate: '1985-03-15', expiryDate: '2030-01-01', today: TODAY }
  const picked = pickIssueDate([[date(2, 1, 2020)], [date(2, 1, 2021)]], card)
  assert.equal(picked.status, 'unverified')
  assert.ok(picked.warnings.some((warning) => /several dates fit/i.test(warning)))
})

test('pickIssueDate offers the date of the earlier pass when several fitting dates were read equally often', () => {
  const card = { birthDate: '1995-08-01', expiryDate: '2034-06-17', today: TODAY }
  // spec2-01 (WebKit): the first pass read the true date, the second a misread year
  const picked = pickIssueDate([[date(17, 6, 2024)], [date(17, 6, 2026)]], card)
  assert.equal(picked.status, 'unverified')
  assert.equal(picked.date, '17.06.2024')
  assert.equal(pickIssueDate([[], [date(17, 6, 2026)], [date(17, 6, 2024)]], card).date, '17.06.2026')
})

test('pickIssueDate gives none for a single plausible date that does not fit the expiry date, never a prefilled guess', () => {
  const context = { birthDate: '1990-01-01', expiryDate: '2031-02-02', today: TODAY }
  for (const reads of [once([date(15, 6, 2020)]), twice([date(15, 6, 2020)])]) {
    const picked = pickIssueDate(reads, context)
    assert.equal(picked.status, 'none')
    assert.equal(picked.date, '')
    assert.ok(picked.warnings.some((warning) => /type the issue date/i.test(warning)))
  }
})

test('pickIssueDate discards the birth and expiry dates printed on a passport page', () => {
  const candidates = [date(1, 8, 1985), date(20, 3, 2010), date(20, 3, 2015)]
  const picked = pickIssueDate(twice(candidates), { birthDate: '1985-08-01', expiryDate: '2015-03-20', today: TODAY })
  assert.deepEqual(picked, { date: '20.03.2010', status: 'verified', warnings: [] })
})

test('pickIssueDate discards two-digit copies of the birth and expiry dates', () => {
  const candidates = [date(1, 8, 85, 2), date(20, 3, 10, 2), date(20, 3, 15, 2)]
  const picked = pickIssueDate(twice(candidates), { birthDate: '1985-08-01', expiryDate: '2015-03-20', today: TODAY })
  assert.equal(picked.date, '20.03.2010')
  assert.equal(picked.status, 'verified')
})

test('pickIssueDate verifies a date issued this year', () => {
  const picked = pickIssueDate(twice([date(17, 6, 2024)]), { birthDate: '1995-08-01', expiryDate: '2034-06-17', today: TODAY })
  assert.equal(picked.status, 'verified')
  assert.equal(picked.date, '17.06.2024')
})

test('pickIssueDate keeps the only fitting date even when other plausible dates are present', () => {
  const picked = pickIssueDate([[date(5, 5, 2020), date(17, 6, 2024)], [date(17, 6, 2024)]], {
    birthDate: '1995-08-01', expiryDate: '2034-06-17', today: TODAY,
  })
  assert.equal(picked.status, 'verified')
  assert.equal(picked.date, '17.06.2024')
})

test('pickIssueDate does not verify when several distinct dates fit, and offers the one more passes read', () => {
  const picked = pickIssueDate([[date(10, 5, 2020), date(10, 5, 2025)], [date(10, 5, 2020)]], {
    birthDate: '1990-01-01', expiryDate: '2030-05-10', today: TODAY,
  })
  assert.equal(picked.status, 'unverified')
  assert.equal(picked.date, '10.05.2020')
  assert.ok(picked.warnings.some((warning) => /several dates fit/i.test(warning)))
})

test('pickIssueDate returns none when nothing is plausible, or there are no passes', () => {
  for (const reads of [[], [[]], [[], []], null, undefined]) {
    const none = pickIssueDate(reads, { birthDate: '1990-01-01', expiryDate: '2030-05-10', today: TODAY })
    assert.equal(none.date, '')
    assert.equal(none.status, 'none')
    assert.ok(none.warnings.some((warning) => /type the issue date/i.test(warning)))
  }
})

test('pickIssueDate returns none when several plausible dates remain and none fits', () => {
  const picked = pickIssueDate(twice([date(3, 4, 2015), date(9, 9, 2019)]), { birthDate: '1990-01-01', expiryDate: '2030-05-10', today: TODAY })
  assert.equal(picked.status, 'none')
  assert.equal(picked.date, '')
})

test('pickIssueDate rejects dates in the future, before birth, or not before expiry', () => {
  const context = { birthDate: '1990-01-01', expiryDate: '2037-01-01', today: TODAY }
  assert.equal(pickIssueDate(twice([date(1, 1, 2027)]), context).status, 'none')
  assert.equal(pickIssueDate(twice([date(1, 1, 1989)]), context).status, 'none')
  assert.equal(pickIssueDate(twice([date(2, 1, 2037)]), context).status, 'none')
  assert.equal(pickIssueDate(twice([date(1, 1, 1990)]), context).status, 'none')
})

test('pickIssueDate accepts today as the issue date', () => {
  const picked = pickIssueDate(twice([date(22, 11, 2026)]), { birthDate: '1990-01-01', expiryDate: '2036-11-22', today: TODAY })
  assert.equal(picked.status, 'verified')
})

test('pickIssueDate handles issue dates on 29 February', () => {
  const issued = twice([date(29, 2, 2016)])
  const context = (expiryDate) => ({ birthDate: '1980-01-01', expiryDate, today: TODAY })
  assert.equal(pickIssueDate(issued, context('2026-02-28')).status, 'verified')
  assert.equal(pickIssueDate(issued, context('2026-03-01')).status, 'verified')
  assert.equal(pickIssueDate(issued, context('2026-02-27')).status, 'verified')
  assert.equal(pickIssueDate(issued, context('2026-03-02')).status, 'none')
  assert.equal(pickIssueDate(issued, context('2024-02-29')).status, 'verified')
})

test('pickIssueDate accepts an expiry on 29 February one day short of N years', () => {
  const picked = pickIssueDate(twice([date(1, 3, 2019)]), { birthDate: '1980-01-01', expiryDate: '2024-02-29', today: TODAY })
  assert.equal(picked.status, 'verified')
})

test('pickIssueDate verifies validity periods of 1 to 15 years only', () => {
  const context = (expiryDate) => ({ birthDate: '1980-01-01', expiryDate, today: TODAY })
  assert.equal(pickIssueDate(twice([date(10, 4, 2026)]), context('2027-04-10')).status, 'verified')
  assert.equal(pickIssueDate(twice([date(10, 4, 2010)]), context('2025-04-09')).status, 'verified')
  assert.equal(pickIssueDate(twice([date(10, 4, 2010)]), context('2026-04-10')).status, 'none')
})

test('pickIssueDate resolves two-digit years by the century that fits', () => {
  const noBirth = { birthDate: '', expiryDate: '2030-05-14', today: TODAY }
  assert.deepEqual(pickIssueDate(twice([date(15, 5, 20, 2)]), noBirth), { date: '15.05.2020', status: 'verified', warnings: [] })
  const old = { birthDate: '1940-02-02', expiryDate: '2008-05-14', today: TODAY }
  assert.equal(pickIssueDate(twice([date(15, 5, 98, 2)]), old).date, '15.05.1998')
})

test('pickIssueDate without an expiry date cannot check anything and gives none', () => {
  const picked = pickIssueDate(twice([date(17, 6, 2024)]), { birthDate: '1995-08-01', expiryDate: '', today: TODAY })
  assert.equal(picked.status, 'none')
  assert.equal(picked.date, '')
})

test('pickIssueDate returns frozen results', () => {
  const picked = pickIssueDate(twice([date(17, 6, 2024)]), { birthDate: '1995-08-01', expiryDate: '2034-06-17', today: TODAY })
  assert.ok(Object.isFrozen(picked))
  assert.ok(Object.isFrozen(picked.warnings))
})

// --- pickIssueDate on a passport data page (the expiry date is printed in the area read) ---------------------------
// A misread year of the printed expiry date keeps its day and month, so it can fit as an issue date, and two passes
// at different scales can repeat the misread (glare or a finger over one digit). On a passport page such a date is
// verified only when a pass also read a second date with that day and month: then they are two different prints.

const PASSPORT_PAGE = Object.freeze({ birthDate: '1984-03-07', expiryDate: '2028-03-14', today: TODAY, expiryPrinted: true })

test('pickIssueDate does not verify a passport date that may be the printed expiry with a misread year (occlusion)', () => {
  // occ06/occ07: no issue date printed; the printed expiry 14.03.2028 read as 14.03.2023 by every pass
  const picked = pickIssueDate(twice([date(7, 3, 1984), date(14, 3, 2023)]), PASSPORT_PAGE)
  assert.equal(picked.status, 'unverified')
  assert.equal(picked.date, '14.03.2023')
  assert.ok(picked.warnings.some((warning) => /expiry date misread.*check the issue date/i.test(warning)))
})

test('pickIssueDate does not let a correct read of the expiry in another pass vouch for a misread one', () => {
  // occ08-p1 (WebKit): passes 1 and 5 read 14.03.2026, pass 2 the true expiry, never in the same pass
  const reads = [[date(7, 3, 1984), date(14, 3, 2026)], [date(7, 3, 1984), date(14, 3, 2028)], [date(7, 3, 1984)], [date(7, 3, 1984)], [date(7, 3, 1984), date(14, 3, 2026)]]
  assert.equal(pickIssueDate(reads, PASSPORT_PAGE).status, 'unverified')
})

test('pickIssueDate does not verify two different misreads that land on the same passport date', () => {
  // review case A: issue 10.02.2023 read as 2025 by one pass, the printed expiry 2028 read as 2025 by another
  const context = { birthDate: '1984-03-07', expiryDate: '2028-02-10', today: TODAY, expiryPrinted: true }
  const reads = [findDateCandidates('Date of issue 10 FEB 2025'), findDateCandidates('Date of expiry 10 FEB 2025')]
  assert.equal(pickIssueDate(reads, context).status, 'unverified')
})

test('pickIssueDate does not take a birth date on the expiry day and month for the printed expiry', () => {
  // a passport that expires on the holder's birthday: the birth date is not a second print of the expiry
  const context = { birthDate: '1984-03-14', expiryDate: '2028-03-14', today: TODAY, expiryPrinted: true }
  assert.equal(pickIssueDate(twice([date(14, 3, 1984), date(14, 3, 2023)]), context).status, 'unverified')
})

test('pickIssueDate verifies a passport issue date read beside the printed expiry date', () => {
  const picked = pickIssueDate(twice([date(7, 3, 1984), date(14, 3, 2018), date(14, 3, 2028)]), PASSPORT_PAGE)
  assert.deepEqual(picked, { date: '14.03.2018', status: 'verified', warnings: [] })
})

test('pickIssueDate verifies a passport issue date read beside a misread print of the expiry date', () => {
  // Bulgarian passport: issue 20.03.2010, expiry 20.03.2015 often read as 20.03.2018; one pass reading both suffices
  const context = { birthDate: '1985-08-01', expiryDate: '2015-03-20', today: TODAY, expiryPrinted: true }
  const reads = [[date(1, 8, 1985), date(20, 3, 2010), date(20, 3, 2018)], [date(20, 3, 2010)], [date(1, 8, 1985)]]
  assert.deepEqual(pickIssueDate(reads, context), { date: '20.03.2010', status: 'verified', warnings: [] })
})

test('pickIssueDate verifies a passport issue date whose day and month differ from the expiry date', () => {
  // printed expiry one day short of 10 years: the issue date cannot be a misread of it
  const picked = pickIssueDate(twice([date(15, 3, 2018)]), PASSPORT_PAGE)
  assert.equal(picked.status, 'verified')
  assert.equal(picked.date, '15.03.2018')
})

test('pickIssueDate verifies an ID card date on the expiry day and month (no expiry printed beside the code lines)', () => {
  const card = { birthDate: '1995-08-01', expiryDate: '2034-06-17', today: TODAY, expiryPrinted: false }
  assert.equal(pickIssueDate(twice([date(17, 6, 2024)]), card).status, 'verified')
})

// --- pickIssueDate with the crop each pass read -----------------------------------------------------------------
// Passes over the same crop (only the page mode differs) see the same pixels: they count once towards agreement,
// and two of them do not show two prints either (they may be two readings of one print).

test('pickIssueDate counts passes over the same crop once towards agreement', () => {
  const card = { birthDate: '1985-08-01', expiryDate: '2019-08-01', today: TODAY }
  assert.equal(pickIssueDate(twice([date(1, 8, 2009)]), card, [26, 26]).status, 'unverified')
  assert.equal(pickIssueDate(twice([date(1, 8, 2009)]), card, [26, 40]).status, 'verified')
  assert.equal(pickIssueDate([[date(1, 8, 2009)], [], [date(1, 8, 2009)]], card, [26, 40, 26]).status, 'unverified')
})

test('pickIssueDate does not take two page modes over one crop for two prints of the expiry day and month', () => {
  // spec3-11 shape: the 26 crop read as 20.03.2015 in one page mode and 20.03.2010 in the other
  const context = { birthDate: '1985-08-01', expiryDate: '2015-03-20', today: TODAY, expiryPrinted: true }
  const reads = [[date(20, 3, 2015)], [date(20, 3, 2010)], [date(20, 3, 2010)]]
  assert.equal(pickIssueDate(reads, context, [26, 40, 26]).status, 'unverified')
  assert.equal(pickIssueDate([[date(20, 3, 2015), date(20, 3, 2010)], [date(20, 3, 2010)]], context, [26, 40]).status, 'verified')
})
