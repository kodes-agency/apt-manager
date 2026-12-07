import { test } from 'node:test'
import assert from 'node:assert/strict'
import { VALIDITY_RULES, deduceIssueDate, issueDateOf } from '../src/issue-date.js'
import { parseMrzText, toEstiFields } from '../src/pipeline.js'
import { td1, td3 } from './mrz-builders.mjs'

// A made-up state's rules, so these tests pin down the method, not any country's law: minors 5 years, adults 10.
const XXX_ID = Object.freeze({
  bands: Object.freeze([
    Object.freeze({ fromAge: 0, belowAge: 18, years: 5 }),
    Object.freeze({ fromAge: 18, belowAge: Infinity, years: 10 }),
  ]),
  cappedExpiries: Object.freeze([]),
})
const RULES = Object.freeze({ XXX: Object.freeze({ ID: XXX_ID }) })
const TODAY = '2026-12-07'
const UNKNOWN = Object.freeze({ status: 'unknown', candidates: [] })
const deduce = (input) => deduceIssueDate({ issuingState: 'XXX', nationality: 'XXX', documentCode: 'ID', today: TODAY, ...input }, RULES)

test('an adult card: the issue date is the same day, the validity years before the expiry date', () => {
  const issue = deduce({ birthDate: '1995-08-01', expiryDate: '2034-06-17' })
  assert.deepEqual(issue, { status: 'deduced', candidates: [{ date: '17.06.2024', years: 10 }] })
  assert.ok(Object.isFrozen(issue) && Object.isFrozen(issue.candidates))
})

test("the holder's age decides the validity: a minor's card gets the minors' years", () => {
  assert.deepEqual(deduce({ birthDate: '2010-01-01', expiryDate: '2029-05-10' }), {
    status: 'deduced', candidates: [{ date: '10.05.2024', years: 5 }],
  })
})

test('the age counts on the day of the application, which can be weeks before the issue date', () => {
  // applied at 17 (minors' 5 years), the card issued just after the 18th birthday
  assert.deepEqual(deduce({ birthDate: '2000-06-10', expiryDate: '2023-06-20' }), {
    status: 'deduced', candidates: [{ date: '20.06.2018', years: 5 }],
  })
})

test('an expiry on 28 February may come from an issue on 29 February: both dates, for the guest to check', () => {
  assert.deepEqual(deduce({ birthDate: '1980-05-05', expiryDate: '2034-02-28' }), {
    status: 'ambiguous', candidates: [{ date: '28.02.2024', years: 10 }, { date: '29.02.2024', years: 10 }],
  })
  assert.deepEqual(deduce({ birthDate: '1980-05-05', expiryDate: '2034-03-01' }), {
    status: 'ambiguous', candidates: [{ date: '29.02.2024', years: 10 }, { date: '01.03.2024', years: 10 }],
  })
  assert.equal(deduce({ birthDate: '1980-05-05', expiryDate: '2035-02-28' }).status, 'deduced', '2025 has no 29 February')
})

test('without a birth date every age band is possible, so every fitting date is offered', () => {
  assert.deepEqual(deduce({ birthDate: '', expiryDate: '2030-04-02' }), {
    status: 'ambiguous', candidates: [{ date: '02.04.2020', years: 10 }, { date: '02.04.2025', years: 5 }],
  })
})

test('an issue date in the future or before the birth date is impossible', () => {
  assert.deepEqual(deduce({ birthDate: '1990-01-01', expiryDate: '2040-01-01' }), UNKNOWN)
  assert.deepEqual(deduce({ birthDate: '2024-03-01', expiryDate: '2029-02-01' }), UNKNOWN)
})

test('no rule for the issuing state or the document, or no expiry date: the guest is asked', () => {
  assert.deepEqual(deduce({ issuingState: 'YYY', nationality: 'YYY', birthDate: '1995-08-01', expiryDate: '2034-06-17' }), UNKNOWN)
  assert.deepEqual(deduce({ documentCode: 'IR', birthDate: '1995-08-01', expiryDate: '2034-06-17' }), UNKNOWN)
  assert.deepEqual(deduce({ birthDate: '1995-08-01', expiryDate: '' }), UNKNOWN)
})

test("a state's rules hold only for its own citizens: a holder of another nationality is asked", () => {
  // Identity cards and passports go to citizens only. No check digit covers the codes, so a residence permit misread
  // as an identity card would also need its nationality misread before a citizen's rule applied.
  assert.deepEqual(deduce({ nationality: 'YYY', birthDate: '1995-08-01', expiryDate: '2034-06-17' }), UNKNOWN)
})

test('the age band counts at most 90 days before the date of issue', () => {
  // 18 on 10.06.2018: 90 days before a 07.09.2018 issue the holder was 17, so the minors' 5 years fit ...
  assert.deepEqual(deduce({ birthDate: '2000-06-10', expiryDate: '2023-09-07' }), {
    status: 'deduced', candidates: [{ date: '07.09.2018', years: 5 }],
  })
  // ... a day later they no longer do, and the adults' 10 years would need an issue at 13
  assert.deepEqual(deduce({ birthDate: '2000-06-10', expiryDate: '2023-09-08' }), UNKNOWN)
})

test('a rule holds only for documents issued in its date range', () => {
  const ranged = Object.freeze({ XXX: Object.freeze({ ID: Object.freeze({
    bands: Object.freeze([
      Object.freeze({ fromAge: 18, belowAge: Infinity, years: 5, issuedTo: '2019-12-31' }),
      Object.freeze({ fromAge: 18, belowAge: Infinity, years: 10, issuedFrom: '2020-01-01' }),
    ]),
    cappedExpiries: Object.freeze([]),
  }) }) })
  const deduceRanged = (expiryDate) => deduceIssueDate({ issuingState: 'XXX', nationality: 'XXX', documentCode: 'ID', birthDate: '1980-01-01', expiryDate, today: TODAY }, ranged)
  assert.deepEqual(deduceRanged('2024-12-31'), { status: 'deduced', candidates: [{ date: '31.12.2019', years: 5 }] })
  assert.deepEqual(deduceRanged('2030-01-01'), { status: 'deduced', candidates: [{ date: '01.01.2020', years: 10 }] })
  assert.deepEqual(deduceRanged('2025-01-01'), UNKNOWN, '5 years back is 2020, after the 5-year rule; 10 years back is 2015, before the 10-year one')
})

test('an expiry date listed as capped gives no date: it may not be the validity years after the issue', () => {
  const capped = Object.freeze({ XXX: Object.freeze({ ID: Object.freeze({ ...XXX_ID, cappedExpiries: Object.freeze(['2031-08-02']) }) }) })
  const input = { issuingState: 'XXX', nationality: 'XXX', documentCode: 'ID', birthDate: '1980-01-01', today: TODAY }
  assert.deepEqual(deduceIssueDate({ ...input, expiryDate: '2031-08-02' }, capped), UNKNOWN)
  assert.deepEqual(deduceIssueDate({ ...input, expiryDate: '2031-08-01' }, capped), { status: 'deduced', candidates: [{ date: '01.08.2021', years: 10 }] })
})

test('an expiry on 29 February needs a date of issue on a 29 February', () => {
  // 10 and 5 years before 29.02.2032 are 2022 and 2027, neither a leap year
  assert.deepEqual(deduce({ birthDate: '1980-05-05', expiryDate: '2032-02-29' }), UNKNOWN)
})

test('of the two leap-day candidates, one can be impossible: the other is then the date', () => {
  // born on 28.02.2024, the holder cannot have a card issued that day; 29.02.2024 is left
  assert.deepEqual(deduce({ birthDate: '2024-02-28', expiryDate: '2029-02-28' }), {
    status: 'deduced', candidates: [{ date: '29.02.2024', years: 5 }],
  })
})

test('codes are looked up as own keys of the rule table only', () => {
  for (const key of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
    assert.deepEqual(deduce({ issuingState: key, nationality: key, birthDate: '1995-08-01', expiryDate: '2034-06-17' }), UNKNOWN, key)
    assert.deepEqual(deduce({ documentCode: key, birthDate: '1995-08-01', expiryDate: '2034-06-17' }), UNKNOWN, key)
  }
})

// ---- documents as scanned ----

/** The date of issue the review shows for code lines (as the check digits verified them) on `today`. */
function issueOfLines(lines, today = TODAY, rules = undefined) {
  const result = parseMrzText(lines.join('\n'))
  return issueDateOf(result, toEstiFields(result, { today }), today, rules)
}

// The made-up rules again, under a real EU code so the citizenship needs a date of issue (not Austrian law): what
// issueDateOf takes from scanned code lines reaches the rules.
const WIRED = Object.freeze({ AUT: Object.freeze({ ID: XXX_ID, I: XXX_ID, P: XXX_ID }) })
const AUSTRIAN = Object.freeze({ issuer: 'AUT', nationality: 'AUT', name: 'MUSTER<<ANNA', sex: 'F' })

test('scanned code lines: the issuing state, document code, nationality and dates reach the rules', () => {
  const card = td1({ ...AUSTRIAN, number: 'AB1234567', birth: '950801', expiry: '340617' })
  assert.deepEqual(issueOfLines(card, TODAY, WIRED), { status: 'deduced', candidates: [{ date: '17.06.2024', years: 10 }] })
  const passport = td3({ ...AUSTRIAN, number: 'P1234567', birth: '520315', expiry: '300101' })
  assert.deepEqual(issueOfLines(passport, TODAY, WIRED), { status: 'deduced', candidates: [{ date: '01.01.2020', years: 10 }] }, 'born 1952, not 2052')
  const expired = td3({ ...AUSTRIAN, number: 'P1234567', birth: '520315', expiry: '991231' })
  assert.deepEqual(issueOfLines(expired, TODAY, WIRED), { status: 'deduced', candidates: [{ date: '31.12.1989', years: 10 }] }, 'expired 1999, not 2099')
  const oneLetterCode = td1({ ...AUSTRIAN, code: 'I<', number: 'AB1234567', birth: '950801', expiry: '340617' })
  assert.deepEqual(issueOfLines(oneLetterCode, TODAY, WIRED), { status: 'deduced', candidates: [{ date: '17.06.2024', years: 10 }] })
  const foreignHolder = td1({ ...AUSTRIAN, nationality: 'GBR', number: 'AB1234567', birth: '950801', expiry: '340617' })
  assert.deepEqual(issueOfLines(foreignHolder, TODAY, WIRED), UNKNOWN)
})

// Ministry of Interior specimens (public domain, docs/research/mrz-esti.md §3) and the date of issue printed on each.
const BG_ID_2024 = ['IDBGRAA00000000<<<<<<<<<<<<<<<', '9508015F3406175BGR9508010133<0', 'IVANOVA<<SLAVINA<GEORGIEVA<<<<'] // 17.06.2024
const BG_ID_2010 = ['IDBGR6000000002<<<<<<<<<<<<<<<', '8508018F1908011BGR8508010133<1', 'IVANOVA<<MARITSA<RADNEVA<<<<<<'] // 01.08.2009
const BG_PASSPORT = ['P<BGRIVANOVA<<MARITSA<RADNEVA<<<<<<<<<<<<<<<', '3000000001BGR8508018F15032098508010133<<<<54'] // 20.03.2010

test('Bulgarian specimens: the date of issue printed on each is the one worked out from its expiry date', () => {
  assert.deepEqual(issueOfLines(BG_ID_2024), { status: 'deduced', candidates: [{ date: '17.06.2024', years: 10 }] })
  assert.deepEqual(issueOfLines(BG_ID_2010), { status: 'deduced', candidates: [{ date: '01.08.2009', years: 10 }] })
  assert.deepEqual(issueOfLines(BG_PASSPORT), { status: 'deduced', candidates: [{ date: '20.03.2010', years: 5 }] })
})

test('a citizenship whose ЕСТИ data needs no date of issue gets no row', () => {
  const ukrainian = td3({ issuer: 'UKR', name: 'SHEVCHENKO<<TARAS', number: 'FA1234567', nationality: 'UKR', birth: '850315', sex: 'M', expiry: '300101' })
  assert.deepEqual(issueOfLines(ukrainian), { status: 'notRequired', candidates: [] })
})

test('code lines whose check digits failed give no date: the expiry date may be misread', () => {
  const broken = [BG_ID_2024[0], BG_ID_2024[1].slice(0, 13) + '9' + BG_ID_2024[1].slice(14), BG_ID_2024[2]]
  assert.deepEqual(issueOfLines(broken), { status: 'skipped', candidates: [] })
})

test('a document without a listed validity rule asks the guest: foreign documents, Bulgarian residence and other passports', () => {
  const british = td3({ issuer: 'GBR', name: 'SMITH<<JOHN', number: '123456789', nationality: 'GBR', birth: '850315', sex: 'M', expiry: '300101' })
  assert.deepEqual(issueOfLines(british), UNKNOWN)
  const residence = td1({ code: 'IR', issuer: 'BGR', number: 'AB1234567', birth: '850315', sex: 'M', expiry: '300101', nationality: 'GBR', name: 'SMITH<<JOHN' })
  assert.deepEqual(issueOfLines(residence), UNKNOWN)
  const diplomatic = td3({ issuer: 'BGR', name: 'IVANOVA<<MARIA', number: '300000000', nationality: 'BGR', birth: '850801', sex: 'F', expiry: '300320' }).map((line, index) => (index === 0 ? 'PD' + line.slice(2) : line))
  assert.deepEqual(issueOfLines(diplomatic), UNKNOWN)
})

// ---- the Bulgarian rules (docs/research/bg-document-validity.md) ----

const bg = (documentCode, birthDate, expiryDate) =>
  deduceIssueDate({ issuingState: 'BGR', nationality: 'BGR', documentCode, birthDate, expiryDate, today: TODAY })
const deduced = (date, years) => ({ status: 'deduced', candidates: [{ date, years }] })

test('Bulgarian ID cards issued until 16.06.2024: 4 years from 14 to 17, 10 years from 18 to 57, none younger', () => {
  assert.deepEqual(bg('ID', '2005-03-10', '2025-04-01'), deduced('01.04.2021', 4))
  assert.deepEqual(bg('ID', '1985-08-01', '2019-08-01'), deduced('01.08.2009', 10))
  assert.deepEqual(bg('ID', '2010-01-01', '2026-01-05'), UNKNOWN, 'a card issued at 12: no ID card before 14')
})

test('Bulgarian ID cards issued until 16.06.2024 had no end date from 58: such an expiry fits no rule', () => {
  // 10 years before 05.05.2020 the holder was 60
  assert.deepEqual(bg('ID', '1950-01-01', '2020-05-05'), UNKNOWN)
})

test('Bulgarian ID cards issued from 17.06.2024: 10 years from 18 at any age, 30 years from 70 on request', () => {
  assert.deepEqual(bg('ID', '1995-08-01', '2034-06-17'), deduced('17.06.2024', 10), 'the first day of the new cards')
  assert.deepEqual(bg('ID', '1960-01-01', '2035-01-10'), deduced('10.01.2025', 10), '65: no longer a card without an end date')
  assert.deepEqual(bg('ID', '1950-01-01', '2035-03-03'), deduced('03.03.2025', 10), '75, the usual 10 years')
  assert.deepEqual(bg('ID', '1950-01-01', '2055-03-03'), deduced('03.03.2025', 30), '75, 30 years on request')
  assert.deepEqual(bg('ID', '2010-01-01', '2029-02-01'), deduced('01.02.2025', 4), '15')
})

test('a Bulgarian ID card expiring on 02.08.2031 gives no date: cards without fingerprints end then at the latest', () => {
  assert.deepEqual(bg('ID', '1980-01-01', '2031-08-02'), UNKNOWN)
  assert.deepEqual(bg('ID', '1980-01-01', '2031-08-01'), deduced('01.08.2021', 10))
})

test('Bulgarian passports: 5 years at any age; 10 years for adults on request from the new model (27.04.2026)', () => {
  assert.deepEqual(bg('P', '2020-01-01', '2028-06-01'), deduced('01.06.2023', 5), 'a child of 3')
  assert.deepEqual(bg('P', '1985-08-01', '2015-03-20'), deduced('20.03.2010', 5))
  assert.deepEqual(bg('P', '1990-01-01', '2036-05-10'), deduced('10.05.2026', 10))
  assert.deepEqual(bg('P', '2010-01-01', '2036-05-10'), UNKNOWN, 'a minor gets 5 years, and 5 years back is in the future')
  assert.deepEqual(bg('P', '1990-01-01', '2035-01-01'), UNKNOWN, 'no 10-year passports in 2025')
})

test('every listed rule: a real age band, whole years, an ordered date range; capped expiries are ISO dates', () => {
  const isoDate = /^\d{4}-\d{2}-\d{2}$/
  for (const [state, documents] of Object.entries(VALIDITY_RULES)) {
    for (const [code, { bands, cappedExpiries }] of Object.entries(documents)) {
      const label = `${state} ${code}`
      assert.ok(bands.length > 0, label)
      for (const rule of bands) {
        assert.ok(rule.fromAge >= 0 && rule.fromAge < rule.belowAge, label)
        assert.ok(Number.isInteger(rule.years) && rule.years > 0, label)
        for (const bound of [rule.issuedFrom, rule.issuedTo]) assert.ok(bound === undefined || isoDate.test(bound), label)
        if (rule.issuedFrom && rule.issuedTo) assert.ok(rule.issuedFrom <= rule.issuedTo, label)
      }
      assert.ok(cappedExpiries.every((date) => isoDate.test(date)), label)
      assert.ok(Object.isFrozen(bands) && bands.every(Object.isFrozen) && Object.isFrozen(cappedExpiries), label)
    }
  }
})
