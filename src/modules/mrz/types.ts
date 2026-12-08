// The parsed-MRZ input of this module: the shape the `mrz` package (5.0.2) returns, plus the flags the app's own
// check-digit repair step sets. Declared here so the pure rules need no import of the browser-only parser.

/** The MRZ fields the rules read. A field the document does not hold is missing, null or empty. */
export interface ParsedMrzFields {
  readonly documentCode?: string | null
  readonly issuingState?: string | null
  readonly nationality?: string | null
  /** YYMMDD; unknown digits are `<` or missing. */
  readonly birthDate?: string | null
  /** YYMMDD. */
  readonly expirationDate?: string | null
  /** `mrz` gives 'male', 'female', 'nonspecified' (the `<` filler) or null (any other letter). */
  readonly sex?: string | null
  readonly lastName?: string | null
  /** Given names separated by one space. */
  readonly firstName?: string | null
  /** Passport (TD3) personal number: the ЕГН of a Bulgarian. */
  readonly personalNumber?: string | null
  /** ID card (TD1) optional data, second line: the ЕГН of a Bulgarian. */
  readonly optional2?: string | null
}

export interface ParsedMrz {
  /** 'TD1' (ID card, 3 lines), 'TD2' or 'TD3' (passport, 2 lines). */
  readonly format: string
  /** Every check digit that covers data passed (the sex has none and is not counted). */
  readonly valid: boolean
  readonly fields: ParsedMrzFields
  readonly documentNumber: string | null
  readonly invalidFields: readonly string[]
  /** The name line was cut or padded to fit its layout: the name may be misread. */
  readonly nameLineRepaired: boolean
  /** The name line is full length and ends in a letter, so the document may have cut the name. */
  readonly nameMayBeTruncated: boolean
  /** The TD3 personal number field has its own valid check digit. */
  readonly personalNumberCheckOk: boolean
}

/** Today's local calendar date, `YYYY-MM-DD`. Always passed in, so the rules never read a clock. */
export type IsoDate = string
