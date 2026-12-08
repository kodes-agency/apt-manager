// The language of the whole page for screen readers: `<html lang>` follows the guest's language on /s/... pages
// (the guest layout puts it in its route context) and stays English everywhere else, the admin included.
import { LOCALE_TAGS, isLocale } from '#/ui'
import type { Locale } from '#/ui'

const GUEST_ROUTE_ID = '/s/$token'

interface MatchLike {
  readonly routeId: string
  readonly context: unknown
}

function localeOf(context: unknown): Locale | null {
  if (typeof context !== 'object' || context === null) return null
  const shell: unknown = Reflect.get(context, 'shell')
  if (typeof shell !== 'object' || shell === null) return null
  const locale: unknown = Reflect.get(shell, 'locale')
  return isLocale(locale) ? locale : null
}

/** The BCP 47 tag for `<html lang>`: the guest's page language, else English. */
export function htmlLangOf(matches: ReadonlyArray<MatchLike>): string {
  const guest = matches.find((match) => match.routeId === GUEST_ROUTE_ID)
  const locale = guest === undefined ? null : localeOf(guest.context)
  return locale === null ? 'en' : LOCALE_TAGS[locale]
}
