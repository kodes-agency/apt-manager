import {
  HeadContent,
  Scripts,
  createRootRoute,
  useRouterState,
} from '@tanstack/react-router'

import appCss from '../styles.css?url'
import { htmlLangOf } from './-html-lang'
import { PROPERTY_BRAND } from '#/shared/brand'
// The two font files every page needs first (src/ui/styles/fonts.css): Manrope Latin for the text (digits and
// punctuation are in it, so Bulgarian pages need it too), and Cormorant Garamond Latin for the property's name in the
// header and the Latin titles. Preloaded, so the title is drawn once in its own face instead of in Georgia and then
// again, a shift of the whole page below it.
import textFont from '@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2?url'
import titleFont from '@fontsource-variable/cormorant-garamond/files/cormorant-garamond-latin-wght-normal.woff2?url'

export const Route = createRootRoute({
  head: () => ({
    meta: [
      {
        charSet: 'utf-8',
      },
      {
        name: 'viewport',
        content: 'width=device-width, initial-scale=1',
      },
      {
        title: PROPERTY_BRAND,
      },
    ],
    links: [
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
  }),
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
