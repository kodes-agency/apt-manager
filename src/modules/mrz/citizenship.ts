// Citizenship from the MRZ nationality code: which codes count, ICAO's "D", and the ЕСТИ rule group.
import { citizenshipGroupOf, isCountryCode } from '#/shared/countries'
import type { CitizenshipGroup } from '#/shared/countries'
import { ALPHA3_TO_ALPHA2 } from './alpha3-to-alpha2'

/** Why the guest must give the citizenship themselves; the form turns each code into a message. */
export type CitizenshipWarning =
  | 'citizenshipMissing'
  | 'britishNationalWithoutCitizenship'
  | 'citizenshipUnknown'

/** ICAO 9303 nationality codes that are not a citizenship: stateless, refugees, unspecified, UN and EU staff. */
const NON_CITIZENSHIP_CODES: readonly string[] = Object.freeze([
  'XXA',
  'XXB',
  'XXC',
  'XXX',
  'UNO',
  'UNA',
  'UNK',
  'EUE',
])
/** British nationals without British citizenship (overseas territories, national (overseas), overseas, subject, protected). */
const BRITISH_NON_CITIZEN_CODES: readonly string[] = Object.freeze([
  'GBD',
  'GBN',
  'GBO',
  'GBS',
  'GBP',
])
/** ICAO 9303 writes Germany as "D"; everything else uses ISO 3166-1 alpha-3. */
const MRZ_TO_ALPHA3: Readonly<Record<string, string>> = Object.freeze({
  D: 'DEU',
})

/** The ISO alpha-3 code for an MRZ country code ('' when there is none). */
export function toAlpha3(code: string | null | undefined): string {
  const text = String(code ?? '')
  return Object.hasOwn(MRZ_TO_ALPHA3, text)
    ? (MRZ_TO_ALPHA3[text] ?? text)
    : text
}

/**
 * Citizenship (ISO alpha-3) from the MRZ nationality code, or '' with the reason when the code is not a citizenship.
 * Allowlist: only a code that is a known country (ISO 3166-1, or the ICAO "D") counts; organisations (XBA, XIM, XCC,
 * XCO, XEC, XPO, XOM ...) and any other code ask the guest. Kosovo (XKK, and RKS as some documents write it) is XK.
 */
export function citizenshipOf(nationalityCode: string): {
  readonly alpha3: string
  readonly warning: CitizenshipWarning | null
} {
  if (!nationalityCode || NON_CITIZENSHIP_CODES.includes(nationalityCode))
    return { alpha3: '', warning: 'citizenshipMissing' }
  if (BRITISH_NON_CITIZEN_CODES.includes(nationalityCode))
    return { alpha3: '', warning: 'britishNationalWithoutCitizenship' }
  const alpha3 = toAlpha3(nationalityCode)
  if (!Object.hasOwn(ALPHA3_TO_ALPHA2, alpha3))
    return { alpha3: '', warning: 'citizenshipUnknown' }
  return { alpha3, warning: null }
}

/**
 * Which ЕСТИ rule group a citizenship falls in; the group lists live in src/shared/countries.ts. Anything that is not
 * a known country code (empty, stateless, refugee, British non-citizen, unreadable) has no group: null, never a value
 * the database would see. Accepts the ICAO "D" for Germany. Kosovo (XK) is a valid shared code, group 'other'.
 */
export function citizenshipGroup(
  alpha3: string | null | undefined,
): CitizenshipGroup | null {
  const code = toAlpha3(alpha3)
  if (!Object.hasOwn(ALPHA3_TO_ALPHA2, code)) return null
  const alpha2 = ALPHA3_TO_ALPHA2[code] ?? ''
  return isCountryCode(alpha2) ? citizenshipGroupOf(alpha2) : null
}
