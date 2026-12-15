import {
  HeadContent,
  Scripts,
  createRootRoute,
  useRouterState,
} from '@tanstack/react-router'

import appCss from '../styles.css?url'
import { htmlLangOf } from './-html-lang'
import { PROPERTY_BRAND } from '#/shared/brand'
import { ICON_FILES, THEME_COLOUR, WEB_MANIFEST_PATH } from '#/shared/app-icons'
// The two font files every page needs first (src/ui/styles/fonts.css): Manrope Latin for the text (digits and
// punctuation are in it, so Bulgarian pages need it too), and Cormorant Garamond Latin for the property's name in the
// header and the Latin titles. Preloaded, so the title is drawn once in its own face instead of in Georgia and then
// again, a shift of the whole page below it.
import textFont from '@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2?url'
import titleFont from '@fontsource-variable/cormorant-garamond/files/cormorant-garamond-latin-wght-normal.woff2?url'

// Only the guest manifest has no start_url, scope or id:
// every guest address holds the guest's own token, so a fixed start address would open a page without it. With none,
// Android Chrome and iOS Safari open the page that was added to the home screen, token included (decision 169; the
// full reasoning is in scripts/icons.ts). The browser bar takes the page's limestone.

export const Route = createRootRoute({
  head: ({ matches }) => {
    const owner = matches.some((match) =>
      /^\/admin(?:\/|$)/i.test(match.pathname),
    )
    return {
      meta: [
        {
          charSet: 'utf-8',
        },
        {
          name: 'viewport',
          content: owner
            ? 'width=device-width, initial-scale=1, viewport-fit=cover'
            : 'width=device-width, initial-scale=1',
        },
        {
          title: PROPERTY_BRAND,
        },
        { name: 'theme-color', content: owner ? '#153c35' : THEME_COLOUR },
        ...(owner
          ? [
              { name: 'apple-mobile-web-app-title', content: 'Expo Host' },
              { name: 'mobile-web-app-capable', content: 'yes' },
            ]
          : []),
      ],
      links: [
        {
          rel: 'manifest',
          href: owner ? '/owner.webmanifest' : WEB_MANIFEST_PATH,
        },
        {
          rel: 'icon',
          href: owner ? '/icons/owner.svg' : ICON_FILES.favicon,
          type: 'image/svg+xml',
        },
        {
          rel: 'icon',
          href: owner ? '/icons/owner-192.png' : ICON_FILES.favicon32,
          type: 'image/png',
          sizes: owner ? '192x192' : '32x32',
        },
        {
          rel: 'apple-touch-icon',
          href: owner ? '/icons/owner-180.png' : ICON_FILES.appleTouch,
        },
        {
          rel: 'preload',
          href: textFont,
          as: 'font',
          type: 'font/woff2',
          crossOrigin: 'anonymous',
        },
        {
          rel: 'preload',
          href: titleFont,
          as: 'font',
          type: 'font/woff2',
          crossOrigin: 'anonymous',
        },
        {
          rel: 'stylesheet',
          href: appCss,
        },
      ],
    }
  },
  shellComponent: RootDocument,
})

function RootDocument({ children }: { children: React.ReactNode }) {
  // Guest pages follow the guest's language (en-GB or bg-BG); every other page, the admin included, is English.
  const lang = useRouterState({
    select: (state) => htmlLangOf(state.matches),
  })
  return (
    <html lang={lang}>
      <head>
        <HeadContent />
      </head>
      <body>
        {children}

        <Scripts />
      </body>
    </html>
  )
}
