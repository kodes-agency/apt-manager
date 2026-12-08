// Small rules for the guest pages' error and not-found screens (GuestRouteError.tsx). Plain functions, tested alone.
import { pickLocale } from '#/ui'
import type { Locale } from '#/ui'

const GUEST_PATH = /^\/s\/([^/]+)(?:\/|$)/

/** True for the stay link and every page under it. */
export function isGuestPath(pathname: string): boolean {
  return GUEST_PATH.test(pathname)
}

/** `/s/<token>` for any guest page's path (the way back to the stay's home), or null outside the guest pages. */
export function guestStayPathOf(pathname: string): string | null {
  const match = GUEST_PATH.exec(pathname)
  return match === null ? null : `/s/${match[1]}`
}

/**
 * The language of a failure screen. Without the guest layout around it nothing has picked a language yet, so use the
 * `?lang=` choice, else the browser's languages (the same rule as the layout's, which reads Accept-Language).
 */
export function localeForFailure(
  lang: string | undefined,
  browserLanguages: readonly string[] | undefined,
): Locale {
  return pickLocale(browserLanguages?.join(','), lang)
}
