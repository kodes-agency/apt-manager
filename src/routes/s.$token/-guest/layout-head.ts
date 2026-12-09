// The guest layout's <head> additions (src/routes/s.$token/route.tsx). Bulgarian pages preload the two Cyrillic files
// they draw in from the first paint: the Manrope for the text and the Cormorant Garamond for the large titles, so
// neither swaps in late and moves the page (the root preloads the Latin files every page needs). Same-origin files,
// so the CSP (font-src 'self') is unchanged; a Bulgarian page downloads them anyway, the preload only starts it early.
// The shell is missing when opening the link failed on the server (the error page): the robots line stays.
import cyrillicTextFont from '@fontsource-variable/manrope/files/manrope-cyrillic-wght-normal.woff2?url'
import cyrillicTitleFont from '@fontsource-variable/cormorant-garamond/files/cormorant-garamond-cyrillic-wght-normal.woff2?url'
import type { GuestShellContext } from './shell-reuse'

const CYRILLIC_FONTS = [cyrillicTextFont, cyrillicTitleFont]

export function guestLayoutHead(shell: GuestShellContext | undefined) {
  return {
    meta: [{ name: 'robots', content: 'noindex, nofollow' }],
    links:
      shell?.locale === 'bg'
        ? CYRILLIC_FONTS.map((href) => ({
            rel: 'preload',
            href,
            as: 'font',
            type: 'font/woff2',
            crossOrigin: 'anonymous' as const,
          }))
        : [],
  }
}
