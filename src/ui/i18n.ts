// English and Bulgarian messages without a library (decision 86). Pure: no React, safe on the server and in tests.
//
// A page keeps one catalogue, a const object with both languages:
//
//   const messages = defineCatalogue({
//     en: { title: 'Your stay', nights: '{count} nights' },
//     bg: { title: 'Вашият престой', nights: '{count} нощувки' },
//   })
//   const t = translator(messages, locale)
//   t('title')                 // 'Your stay'
//   t('nights', { count: 3 })  // '3 nights'; the params are required and type-checked from the English text
//   t('missing')               // type error
//
// In components, `useT(messages)` from src/ui/locale.tsx does the same with the page's locale.

import type { Locale } from '#/shared/locale'

// The languages and the choice of one live in #/shared/locale, so the server picks the same language as the page.
export { DEFAULT_LOCALE, LOCALES, isLocale, pickLocale } from '#/shared/locale'
export type { Locale } from '#/shared/locale'

/** BCP 47 tags for Intl and the `lang` attribute. */
export const LOCALE_TAGS: Readonly<Record<Locale, string>> = {
  en: 'en-GB',
  bg: 'bg-BG',
}

/** Each language's name in itself, for the language switch. */
export const LOCALE_NAMES: Readonly<Record<Locale, string>> = {
  en: 'English',
  bg: 'Български',
}

// --- Catalogues ---------------------------------------------------------------------------------------------

export type Messages = Readonly<Record<string, string>>

/** The `{name}` placeholders of a message, as a union of names. */
export type Placeholders<TText extends string> =
  TText extends `${string}{${infer Name}}${infer Rest}`
    ? Name | Placeholders<Rest>
    : never

export type MessageParams = Readonly<Record<string, string | number>>

type ArgsFor<TText extends string> = [Placeholders<TText>] extends [never]
  ? []
  : [params: Readonly<Record<Placeholders<TText>, string | number>>]

export interface Catalogue<TMessages extends Messages> {
  readonly en: TMessages
  readonly bg: { readonly [TKey in keyof TMessages]: string }
}

export type Translate<TMessages extends Messages> = <
  TKey extends keyof TMessages & string,
>(
  key: TKey,
  ...params: ArgsFor<TMessages[TKey]>
) => string

/** Types a catalogue: the English keys are the keys, and Bulgarian must have exactly the same ones. */
export function defineCatalogue<const TMessages extends Messages>(catalogue: {
  readonly en: TMessages
  readonly bg: { readonly [TKey in keyof TMessages]: string }
}): Catalogue<TMessages> {
  return catalogue
}

const PLACEHOLDER = /\{([a-zA-Z0-9_]+)\}/g

export function interpolate(text: string, params?: MessageParams): string {
  if (!params) return text
  return text.replace(PLACEHOLDER, (whole, name: string) =>
    Object.hasOwn(params, name) ? String(params[name]) : whole,
  )
}

export function translator<TMessages extends Messages>(
  catalogue: Catalogue<TMessages>,
  locale: Locale,
): Translate<TMessages> {
  const messages: Messages = catalogue[locale]
  // A key the types allowed but the object lacks (a cast, data from outside) shows as itself rather than throwing.
  return (key, ...params) =>
    interpolate(Object.hasOwn(messages, key) ? messages[key] : key, params[0])
}

/**
 * What is wrong with a catalogue: a key missing or empty in one language, or a placeholder that the two languages
 * do not share. Call it in the page's unit test: `expect(catalogueProblems(messages)).toEqual([])`.
 */
export function catalogueProblems<TMessages extends Messages>(
  catalogue: Catalogue<TMessages>,
): ReadonlyArray<string> {
  const names = (text: string) =>
    [...text.matchAll(PLACEHOLDER)]
      .map((match) => match[1])
      .sort()
      .join(',')
  const en: Messages = catalogue.en
  const bg: Messages = catalogue.bg
  const keys = [...new Set([...Object.keys(en), ...Object.keys(bg)])]
  return keys.flatMap((key) => {
    const english = en[key]
    const bulgarian = bg[key]
    if (!english) return [`${key}: missing in en`]
    if (!bulgarian) return [`${key}: missing in bg`]
    return names(english) === names(bulgarian)
      ? []
      : [`${key}: placeholders differ between en and bg`]
  })
}
