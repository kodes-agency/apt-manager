// The language switch's address for this page in another language: the same search with `lang` set, so a switch
// keeps the rest (the check-in step). Pure, so it is unit-tested.
import type { Locale } from '#/ui'

export function languageHref(search: string, locale: Locale): string {
  const params = new URLSearchParams(search)
  params.set('lang', locale)
  return `?${params.toString()}`
}
