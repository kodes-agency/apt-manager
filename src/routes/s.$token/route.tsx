// The guest layout (/s/<token>/...): opens the link once before anything under it loads, then frames the pages
// with the property name, the English/Bulgarian switch and the three-page navigation (decisions 86, 119). Any
// failure shows the one generic page and nothing else. The pages themselves (home, check-in, access) are children.
import { Outlet, createFileRoute, useRouterState } from '@tanstack/react-router'
// Bulgarian pages set their text in the Cyrillic Manrope: preloaded on those pages only, so the words are drawn in
// it from the start instead of swapping in late (the root preloads the Latin files every page needs).
import cyrillicTextFont from '@fontsource-variable/manrope/files/manrope-cyrillic-wght-normal.woff2?url'
import { getGuestShell } from '#/server/guest/shell'
import { PROPERTY_BRAND } from '#/shared/brand'
import {
  Icon,
  LanguageSwitch,
  PageShell,
  isLocale,
  pickLocale,
  translator,
} from '#/ui'
import type { Locale } from '#/ui'
import { GuestLink } from './-guest/guest-link'
import { DroppedNotice } from './-guest/DroppedNotice'
import { GuestUnavailable } from './-guest/GuestUnavailable'
import { languageHref } from './-guest/language-href'
import { OutboxSync } from './-guest/report-outbox'
import { shellMessages } from './-guest/shell-messages'

interface GuestSearch {
  readonly lang?: Locale
}

export interface GuestShellContext {
  readonly kind: 'ok' | 'unavailable'
  readonly locale: Locale
}

export const Route = createFileRoute('/s/$token')({
  // Optional, so an address without it is not rewritten.
  validateSearch: (search: Record<string, unknown>): GuestSearch =>
    isLocale(search.lang) ? { lang: search.lang } : {},
  // Before every child's loader, so a dead link stops here and the children make no call of their own.
  beforeLoad: async ({ params, search }) => {
    const shell = await getGuestShell({ data: { token: params.token } })
    const context: GuestShellContext = {
      kind: shell.kind,
      locale: pickLocale(shell.acceptLanguage, search.lang),
    }
    return { shell: context }
  },
  head: ({ match }) => ({
    meta: [{ name: 'robots', content: 'noindex, nofollow' }],
    links:
      match.context.shell.locale === 'bg'
        ? [
            {
              rel: 'preload',
              href: cyrillicTextFont,
              as: 'font',
              type: 'font/woff2',
              crossOrigin: 'anonymous',
            },
          ]
        : [],
  }),
  component: GuestLayout,
})

function GuestLayout() {
  const { token } = Route.useParams()
  const { lang } = Route.useSearch()
  const { shell } = Route.useRouteContext()
  const t = translator(shellMessages, shell.locale)
  const search = useRouterState({ select: (state) => state.location.searchStr })
  return (
    <PageShell
      variant="guest"
      locale={shell.locale}
      brand={PROPERTY_BRAND}
      brandNote={t('brandNote')}
      languageSwitch={
        <LanguageSwitch
          current={shell.locale}
          hrefFor={(locale) => languageHref(search, locale)}
        />
      }
      navLabel={t('navLabel')}
      nav={
        shell.kind === 'ok' ? (
          <>
            <GuestLink to="/s/$token" token={token} lang={lang}>
              <Icon name="home" />
              <span>{t('navHome')}</span>
            </GuestLink>
            <GuestLink to="/s/$token/check-in" token={token} lang={lang}>
              <Icon name="id" />
              <span>{t('navCheckIn')}</span>
            </GuestLink>
            <GuestLink to="/s/$token/access" token={token} lang={lang}>
              <Icon name="key" />
              <span>{t('navAccess')}</span>
            </GuestLink>
          </>
        ) : undefined
      }
      footer={t('footer')}
    >
      {shell.kind === 'ok' ? (
        <>
          {/* Sends problem reports saved on the phone without a connection (src/pwa/problem-outbox.ts). */}
          <OutboxSync token={token} />
          <DroppedNotice />
          <Outlet />
        </>
      ) : (
        <GuestUnavailable />
      )}
    </PageShell>
  )
}
