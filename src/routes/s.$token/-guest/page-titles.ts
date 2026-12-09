// The browser tab's title of each guest page, in the guest's language: the page's name and the property's. Fixed
// words only: no name, date or anything else of the guest's goes into a title (tabs and history show it).
import { PROPERTY_BRAND } from '#/shared/brand'
import { defineCatalogue, translator } from '#/ui'
import type { Locale } from '#/ui'

export const pageTitleMessages = defineCatalogue({
  en: {
    home: 'Your stay',
    checkIn: 'Online check-in',
    access: 'Access',
    report: 'Report a problem',
    guide: 'Guide',
  },
  bg: {
    home: 'Вашият престой',
    checkIn: 'Онлайн настаняване',
    access: 'Достъп',
    report: 'Съобщете за проблем',
    guide: 'Упътване',
  },
})

export type GuestPage = keyof (typeof pageTitleMessages)['en']

/** What the guest layout puts in its route context: whether the link opened, and the page language. */
interface ShellLike {
  readonly kind: 'ok' | 'unavailable'
  readonly locale: Locale
}

/** A link that did not open names no page: the tab shows the property alone, like the generic page it gets. */
export function guestPageTitle(page: GuestPage, shell: ShellLike): string {
  if (shell.kind !== 'ok') return PROPERTY_BRAND
  return `${translator(pageTitleMessages, shell.locale)(page)} · ${PROPERTY_BRAND}`
}

/** The `head` of a guest page: its title, from the layout's context. */
export function guestPageHead(page: GuestPage, shell: ShellLike) {
  return { meta: [{ title: guestPageTitle(page, shell) }] }
}
