// The guest's language, worked out once for the pages and for the check-in record: the language switch's choice,
// else the browser's most preferred language that we have. Pure, safe on the server and in the browser.

export const LOCALES = ['en', 'bg'] as const
export type Locale = (typeof LOCALES)[number]
export const DEFAULT_LOCALE: Locale = 'en'

export function isLocale(value: unknown): value is Locale {
  return (
    typeof value === 'string' &&
    (LOCALES as ReadonlyArray<string>).includes(value)
  )
}

const MAX_HEADER_LENGTH = 512
const QUALITY = /^q=(0(\.\d{0,3})?|1(\.0{0,3})?)$/i

interface Preference {
  readonly language: string
  readonly quality: number
  readonly order: number
}

function parsePreference(part: string, order: number): Preference | null {
  const [tag = '', ...parameters] = part.split(';').map((piece) => piece.trim())
  const language = tag.split('-')[0]?.toLowerCase() ?? ''
  if (!/^[a-z]{2,8}$/.test(language)) return null
  const qualityParameter = parameters.find((piece) => /^q=/i.test(piece))
  if (qualityParameter === undefined) return { language, quality: 1, order }
  if (!QUALITY.test(qualityParameter)) return null
  return { language, quality: Number(qualityParameter.slice(2)), order }
}

/**
 * The page language. A valid `override` (the guest's choice from the language switch) wins. Otherwise the
 * browser's most preferred language that we have, from the Accept-Language header: Bulgarian when that is `bg`
 * (any region), English for everything else, including a missing or broken header.
 */
export function pickLocale(
  acceptLanguage: string | null | undefined,
  override?: string | null,
): Locale {
  const chosen = override?.trim().toLowerCase()
  if (isLocale(chosen)) return chosen
  if (!acceptLanguage) return DEFAULT_LOCALE
  const preferences = acceptLanguage
    .slice(0, MAX_HEADER_LENGTH)
    .split(',')
    .map(parsePreference)
    .filter((preference): preference is Preference => preference !== null)
    .filter((preference) => preference.quality > 0)
    .sort((a, b) => b.quality - a.quality || a.order - b.order)
  const best = preferences.find((preference) => isLocale(preference.language))
  return best && isLocale(best.language) ? best.language : DEFAULT_LOCALE
}
