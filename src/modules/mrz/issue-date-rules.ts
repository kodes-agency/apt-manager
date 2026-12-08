// The validity rules of identity documents by issuing state, from which the date of issue is worked out. Only rules
// checked in the law are listed; sources and open points: docs/research/bg-document-validity.md.

/**
 * `years` of validity for a holder aged fromAge ≤ age < belowAge on the day of the application, for documents issued
 * from issuedFrom to issuedTo (ISO dates, both included; no bound when left out).
 */
export interface ValidityRule {
  readonly fromAge: number
  readonly belowAge: number
  readonly years: number
  readonly issuedFrom?: string
  readonly issuedTo?: string
}

/** `cappedExpiries`: expiry dates (ISO) a law may have printed instead of the validity years, which give no date. */
export interface DocumentRules {
  readonly bands: readonly ValidityRule[]
  readonly cappedExpiries: readonly string[]
}

/** Issuing state (MRZ code) → document code (MRZ, fillers dropped) → rules. */
export type RuleTable = Readonly<
  Record<string, Readonly<Record<string, DocumentRules>>>
>

const NONE: readonly string[] = Object.freeze([])
const rule = (fields: ValidityRule): ValidityRule => Object.freeze(fields)

// Bulgarian ID cards (ЗБЛД чл. 30). Not listed: the 12-month card for someone whose fingerprints cannot be taken for
// the time being (чл. 30, ал. 2). Listing it would make every card in its last year ambiguous; such a rare card gets
// a wrong date here, which the guest corrects when confirming.
const BG_ID_CARD: DocumentRules = Object.freeze({
  bands: Object.freeze([
    // issued until 16.06.2024 (чл. 30, ал. 2 as in force 1999–2025); from 58 these cards had no end date
    rule({ fromAge: 14, belowAge: 18, years: 4, issuedTo: '2024-06-16' }),
    rule({ fromAge: 18, belowAge: 58, years: 10, issuedTo: '2024-06-16' }),
    // issued from 17.06.2024 (Правилник § 11, ДВ 46/2024; чл. 30, ал. 1 since ДВ 52/2025); from 70, 30 years on request
    rule({ fromAge: 14, belowAge: 18, years: 4, issuedFrom: '2024-06-17' }),
    rule({
      fromAge: 18,
      belowAge: Infinity,
      years: 10,
      issuedFrom: '2024-06-17',
    }),
    rule({
      fromAge: 70,
      belowAge: Infinity,
      years: 30,
      issuedFrom: '2024-06-17',
    }),
  ]),
  // Cards without fingerprints end on 02.08.2031 at the latest (§ 24, ал. 2 ПЗР, ДВ 65/2023). A card printed with that
  // date instead of its 10 years cannot be told from one issued on 02.08.2021.
  cappedExpiries: Object.freeze(['2031-08-02']),
})

// Bulgarian passports (ЗБЛД чл. 36). Not listed, as for ID cards: up to 12 months without fingerprints (ал. 3).
const BG_PASSPORT: DocumentRules = Object.freeze({
  bands: Object.freeze([
    // 5 years at any age (ал. 1; kept by § 25 ПЗР, ДВ 65/2023, until 10-year passports can be made) ...
    rule({ fromAge: 0, belowAge: Infinity, years: 5 }),
    // ... and 10 years for adults who ask, from the new model. Its start (27.04.2026) is from news reports only: an
    // earlier real start leaves earlier 10-year passports 'unknown', never wrong.
    rule({
      fromAge: 18,
      belowAge: Infinity,
      years: 10,
      issuedFrom: '2026-04-27',
    }),
  ]),
  cappedExpiries: NONE,
})

export const VALIDITY_RULES: RuleTable = Object.freeze({
  BGR: Object.freeze({ ID: BG_ID_CARD, P: BG_PASSPORT }),
})
