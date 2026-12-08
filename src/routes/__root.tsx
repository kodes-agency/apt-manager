import {
  HeadContent,
  Scripts,
  createRootRoute,
  useRouterState,
} from '@tanstack/react-router'

import appCss from '../styles.css?url'
import { htmlLangOf } from './-html-lang'
// The one font file every page needs first (src/ui/styles/fonts.css): Alegreya, Latin (digits and punctuation
// are in it, so Bulgarian pages need it too).
import bookFont from '@fontsource-variable/alegreya/files/alegreya-latin-wght-normal.woff2?url'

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
        title: 'Elegance Expo',
      },
    ],
    links: [
      {
        rel: 'preload',
        href: bookFont,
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
