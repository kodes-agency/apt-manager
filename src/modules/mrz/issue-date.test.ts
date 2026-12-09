import { describe, expect, test } from 'vitest'
import { deduceIssueDate, suggestIssueDate } from './issue-date'
import type { DeduceInput } from './issue-date'
import { VALIDITY_RULES } from './issue-date-rules'
import type { RuleTable } from './issue-date-rules'
import { suggestCheckIn } from './suggestions'
import {
  BG_ID_2010,
  BG_ID_2024,
  BG_PASSPORT,
  parsedMrz,
} from './test-fixtures.test-support'

// A made-up state's rules, so these tests pin down the method, not any country's law: minors 5 years, adults 10.
const XXX_ID = Object.freeze({
  bands: Object.freeze([
    Object.freeze({ fromAge: 0, belowAge: 18, years: 5 }),
    Object.freeze({ fromAge: 18, belowAge: Infinity, years: 10 }),
  ]),
  cappedExpiries: Object.freeze([] as readonly string[]),
})
const RULES: RuleTable = Object.freeze({ XXX: Object.freeze({ ID: XXX_ID }) })
const TODAY = '2026-12-07'
const UNKNOWN = { status: 'unknown', candidates: [] }
const BASE: DeduceInput = {
  issuingState: 'XXX',
  nationality: 'XXX',
  documentCode: 'ID',
  birthDate: '',
  expiryDate: '',
  today: TODAY,
}
const deduce = (input: Partial<DeduceInput>) =>
  deduceIssueDate({ ...BASE, ...input }, RULES)
const deduced = (date: string, years: number) => ({
  status: 'deduced',
  candidates: [{ date, years }],
})

describe('deduceIssueDate method', () => {
  test('an adult card: the issue date is the same day, the validity years before the expiry date', () => {
    const issue = deduce({ birthDate: '1995-08-01', expiryDate: '2034-06-17' })
    expect(issue).toEqual(deduced('2024-06-17', 10))
    expect(Object.isFrozen(issue) && Object.isFrozen(issue.candidates)).toBe(
      true,
    )
  })
  test("the holder's age decides the validity: a minor's card gets the minors' years", () => {
    expect(
      deduce({ birthDate: '2010-01-01', expiryDate: '2029-05-10' }),
    ).toEqual(deduced('2024-05-10', 5))
  })
  test('the age counts on the day of the application, which can be weeks before the issue date', () => {
    expect(
      deduce({ birthDate: '2000-06-10', expiryDate: '2023-06-20' }),
    ).toEqual(deduced('2018-06-20', 5))
  })
  test('an expiry on 28 February may come from an issue on 29 February: both dates, for the guest to check', () => {
    expect(
      deduce({ birthDate: '1980-05-05', expiryDate: '2034-02-28' }),
    ).toEqual({
      status: 'ambiguous',
      candidates: [
        { date: '2024-02-28', years: 10 },
        { date: '2024-02-29', years: 10 },
      ],
    })
    expect(
      deduce({ birthDate: '1980-05-05', expiryDate: '2034-03-01' }),
    ).toEqual({
      status: 'ambiguous',
      candidates: [
        { date: '2024-02-29', years: 10 },
        { date: '2024-03-01', years: 10 },
      ],
    })
    expect(
      deduce({ birthDate: '1980-05-05', expiryDate: '2035-02-28' }).status,
    ).toBe('deduced')
  })
  test('without a birth date every age band is possible, so every fitting date is offered', () => {
    expect(deduce({ expiryDate: '2030-04-02' })).toEqual({
      status: 'ambiguous',
      candidates: [
        { date: '2020-04-02', years: 10 },
        { date: '2025-04-02', years: 5 },
      ],
    })
  })
  test('an issue date in the future or before the birth date is impossible', () => {
    expect(
      deduce({ birthDate: '1990-01-01', expiryDate: '2040-01-01' }),
    ).toEqual(UNKNOWN)
    expect(
      deduce({ birthDate: '2024-03-01', expiryDate: '2029-02-01' }),
    ).toEqual(UNKNOWN)
  })
  test('no rule for the issuing state or the document, or no expiry date: the guest is asked', () => {
    const own = { birthDate: '1995-08-01', expiryDate: '2034-06-17' }
    expect(deduce({ ...own, issuingState: 'YYY', nationality: 'YYY' })).toEqual(
      UNKNOWN,
    )
    expect(deduce({ ...own, documentCode: 'IR' })).toEqual(UNKNOWN)
    expect(deduce({ ...own, expiryDate: '' })).toEqual(UNKNOWN)
  })
  test("a state's rules hold only for its own citizens: a holder of another nationality is asked", () => {
    expect(
      deduce({
        nationality: 'YYY',
        birthDate: '1995-08-01',
        expiryDate: '2034-06-17',
      }),
    ).toEqual(UNKNOWN)
  })
  test('the age band counts at most 90 days before the date of issue', () => {
    expect(
      deduce({ birthDate: '2000-06-10', expiryDate: '2023-09-07' }),
    ).toEqual(deduced('2018-09-07', 5))
    expect(
      deduce({ birthDate: '2000-06-10', expiryDate: '2023-09-08' }),
    ).toEqual(UNKNOWN)
  })
  test('a rule holds only for documents issued in its date range', () => {
    const ranged: RuleTable = {
      XXX: {
        ID: {
          bands: [
            {
              fromAge: 18,
              belowAge: Infinity,
              years: 5,
              issuedTo: '2019-12-31',
            },
            {
              fromAge: 18,
              belowAge: Infinity,
              years: 10,
              issuedFrom: '2020-01-01',
            },
          ],
          cappedExpiries: [],
        },
      },
    }
    const run = (expiryDate: string) =>
      deduceIssueDate({ ...BASE, birthDate: '1980-01-01', expiryDate }, ranged)
    expect(run('2024-12-31')).toEqual(deduced('2019-12-31', 5))
    expect(run('2030-01-01')).toEqual(deduced('2020-01-01', 10))
    expect(run('2025-01-01')).toEqual(UNKNOWN)
  })
  test('an expiry date listed as capped gives no date', () => {
    const capped: RuleTable = {
      XXX: { ID: { ...XXX_ID, cappedExpiries: ['2031-08-02'] } },
    }
    const input = { ...BASE, birthDate: '1980-01-01' }
    expect(
      deduceIssueDate({ ...input, expiryDate: '2031-08-02' }, capped),
    ).toEqual(UNKNOWN)
    expect(
      deduceIssueDate({ ...input, expiryDate: '2031-08-01' }, capped),
    ).toEqual(deduced('2021-08-01', 10))
  })
  test('an expiry on 29 February needs a date of issue on a 29 February', () => {
    expect(
      deduce({ birthDate: '1980-05-05', expiryDate: '2032-02-29' }),
    ).toEqual(UNKNOWN)
  })
  test('of the two leap-day candidates, one can be impossible: the other is then the date', () => {
    expect(
      deduce({ birthDate: '2024-02-28', expiryDate: '2029-02-28' }),
    ).toEqual(deduced('2024-02-29', 5))
  })
  test('a 29 February birthday turns the age on 28 February in a common year (ЗЗД чл. 72)', () => {
    expect(
      deduce({ birthDate: '2008-02-29', expiryDate: '2036-02-28' }),
    ).toEqual(deduced('2026-02-28', 10))
  })
  test('codes are looked up as own keys of the rule table only', () => {
    const own = { birthDate: '1995-08-01', expiryDate: '2034-06-17' }
    for (const key of [
      'constructor',
      '__proto__',
      'toString',
      'hasOwnProperty',
    ]) {
      expect(
        deduce({ ...own, issuingState: key, nationality: key }),
        key,
      ).toEqual(UNKNOWN)
      expect(deduce({ ...own, documentCode: key }), key).toEqual(UNKNOWN)
    }
  })
})

describe('Bulgarian rules (docs/research/bg-document-validity.md)', () => {
  const bg = (documentCode: string, birthDate: string, expiryDate: string) =>
    deduceIssueDate({
      issuingState: 'BGR',
      nationality: 'BGR',
      documentCode,
      birthDate,
      expiryDate,
      today: TODAY,
    })

  test('ID cards issued until 16.06.2024: 4 years from 14 to 17, 10 years from 18 to 57, none younger', () => {
    expect(bg('ID', '2005-03-10', '2025-04-01')).toEqual(
      deduced('2021-04-01', 4),
    )
    expect(bg('ID', '1985-08-01', '2019-08-01')).toEqual(
      deduced('2009-08-01', 10),
    )
    expect(bg('ID', '2010-01-01', '2026-01-05')).toEqual(UNKNOWN)
  })
  test('ID cards issued until 16.06.2024 had no end date from 58: such an expiry fits no rule', () => {
    expect(bg('ID', '1950-01-01', '2020-05-05')).toEqual(UNKNOWN)
  })
  test('ID cards issued from 17.06.2024: 10 years from 18 at any age, 30 years from 70 on request', () => {
    expect(bg('ID', '1995-08-01', '2034-06-17')).toEqual(
      deduced('2024-06-17', 10),
    )
    expect(bg('ID', '1960-01-01', '2035-01-10')).toEqual(
      deduced('2025-01-10', 10),
    )
    expect(bg('ID', '1950-01-01', '2035-03-03')).toEqual(
      deduced('2025-03-03', 10),
    )
    expect(bg('ID', '1950-01-01', '2055-03-03')).toEqual(
      deduced('2025-03-03', 30),
    )
    expect(bg('ID', '2010-01-01', '2029-02-01')).toEqual(
      deduced('2025-02-01', 4),
    )
  })
  test('an ID card expiring on 02.08.2031 gives no date: cards without fingerprints end then at the latest', () => {
    expect(bg('ID', '1980-01-01', '2031-08-02')).toEqual(UNKNOWN)
    expect(bg('ID', '1980-01-01', '2031-08-01')).toEqual(
      deduced('2021-08-01', 10),
    )
  })
  test('passports: 5 years at any age; 10 years for adults on request from the new model (27.04.2026)', () => {
    expect(bg('P', '2020-01-01', '2028-06-01')).toEqual(
      deduced('2023-06-01', 5),
    )
    expect(bg('P', '1985-08-01', '2015-03-20')).toEqual(
      deduced('2010-03-20', 5),
    )
    expect(bg('P', '1990-01-01', '2036-05-10')).toEqual(
      deduced('2026-05-10', 10),
    )
    expect(bg('P', '2010-01-01', '2036-05-10')).toEqual(UNKNOWN)
    expect(bg('P', '1990-01-01', '2035-01-01')).toEqual(UNKNOWN)
  })
  test('every listed rule: a real age band, whole years, an ordered date range; capped expiries are ISO dates', () => {
    const isoDate = /^\d{4}-\d{2}-\d{2}$/
    for (const [state, documents] of Object.entries(VALIDITY_RULES)) {
      for (const [code, { bands, cappedExpiries }] of Object.entries(
        documents,
      )) {
        const label = `${state} ${code}`
        expect(bands.length, label).toBeGreaterThan(0)
        for (const rule of bands) {
          expect(rule.fromAge >= 0 && rule.fromAge < rule.belowAge, label).toBe(
            true,
          )
          expect(Number.isInteger(rule.years) && rule.years > 0, label).toBe(
            true,
          )
          for (const bound of [rule.issuedFrom, rule.issuedTo])
            expect(bound === undefined || isoDate.test(bound), label).toBe(true)
          if (rule.issuedFrom && rule.issuedTo)
            expect(rule.issuedFrom <= rule.issuedTo, label).toBe(true)
        }
        expect(
          cappedExpiries.every((date) => isoDate.test(date)),
          label,
        ).toBe(true)
        expect(
          Object.isFrozen(bands) &&
            bands.every(Object.isFrozen) &&
            Object.isFrozen(cappedExpiries),
          label,
        ).toBe(true)
      }
    }
  })
})

describe('suggestIssueDate for a parsed MRZ', () => {
  const issueOf = (mrz = parsedMrz(), today = TODAY, rules?: RuleTable) =>
    suggestIssueDate(mrz, suggestCheckIn(mrz, { today }), today, rules)

  // The made-up rules again, under a real EU code so the citizenship needs a date of issue (not Austrian law).
  const WIRED: RuleTable = { AUT: { ID: XXX_ID, I: XXX_ID, P: XXX_ID } }
  const austrian = (
    documentCode: string,
    birthDate: string,
    expirationDate: string,
    extra = {},
  ) =>
    parsedMrz({
      fields: {
        documentCode,
        issuingState: 'AUT',
        nationality: 'AUT',
        birthDate,
        expirationDate,
        ...extra,
      },
    })

  test('the issuing state, document code, nationality and dates reach the rules', () => {
    expect(issueOf(austrian('ID', '950801', '340617'), TODAY, WIRED)).toEqual(
      deduced('2024-06-17', 10),
    )
    expect(issueOf(austrian('P', '520315', '300101'), TODAY, WIRED)).toEqual(
      deduced('2020-01-01', 10),
    )
    expect(issueOf(austrian('P', '520315', '991231'), TODAY, WIRED)).toEqual(
      deduced('1989-12-31', 10),
    )
    expect(issueOf(austrian('I<', '950801', '340617'), TODAY, WIRED)).toEqual(
      deduced('2024-06-17', 10),
    )
    expect(
      issueOf(
        austrian('ID', '950801', '340617', { nationality: 'GBR' }),
        TODAY,
        WIRED,
      ),
    ).toEqual(UNKNOWN)
  })
  test('Bulgarian specimens: the date of issue printed on each is the one worked out from its expiry date', () => {
    expect(issueOf(BG_ID_2024)).toEqual(deduced('2024-06-17', 10))
    expect(issueOf(BG_ID_2010)).toEqual(deduced('2009-08-01', 10))
    expect(issueOf(BG_PASSPORT)).toEqual(deduced('2010-03-20', 5))
  })
  test('a citizenship whose ЕСТИ data needs no date of issue gets no row', () => {
    const ukrainian = parsedMrz({
      fields: { issuingState: 'UKR', nationality: 'UKR' },
    })
    expect(issueOf(ukrainian)).toEqual({
      status: 'notRequired',
      candidates: [],
    })
  })
  test('code lines whose check digits failed give no date: the expiry date may be misread', () => {
    expect(
      issueOf({
        ...BG_ID_2024,
        valid: false,
        invalidFields: ['birthDateCheckDigit'],
      }),
    ).toEqual({ status: 'skipped', candidates: [] })
  })
  test('a document without a listed rule asks the guest: foreign, residence permit, diplomatic passport', () => {
    expect(issueOf(parsedMrz())).toEqual(UNKNOWN)
    const residence = parsedMrz({
      format: 'TD1',
      fields: {
        documentCode: 'IR',
        issuingState: 'BGR',
        nationality: 'GBR',
        expirationDate: '300101',
      },
    })
    expect(issueOf(residence)).toEqual(UNKNOWN)
    const diplomatic = {
      ...BG_PASSPORT,
      fields: {
        ...BG_PASSPORT.fields,
        documentCode: 'PD',
        expirationDate: '300320',
      },
    }
    expect(issueOf(diplomatic)).toEqual(UNKNOWN)
  })
})
