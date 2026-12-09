// The guest pages' own error and not-found screens, in English and Bulgarian. TanStack's defaults are English only and
// draw with inline styles, which the page's CSP refuses. They are wired as router defaults (src/router-defaults.tsx),
// so they cover every guest page without touching the guest layout. Words only: the raw error is never shown (it can
// hold a database message).
import { useRouter, useRouterState } from '@tanstack/react-router'
import type { ErrorComponentProps } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Button, Heading, Lede, LinkButton, PageShell, Stack, useT } from '#/ui'
import type { Locale } from '#/ui'
import { PROPERTY_BRAND } from '#/shared/brand'
import { guestStayPathOf, localeForFailure } from './route-failure'
import { routeFailureMessages } from './route-failure-messages'

const GUEST_ROUTE_ID = '/s/$token'

/** The `?lang=` choice, when it is one. */
function langOf(search: unknown): string | undefined {
  const lang: unknown =
    typeof search === 'object' && search !== null
      ? Reflect.get(search, 'lang')
      : undefined
  return typeof lang === 'string' ? lang : undefined
}

/** The locale and frame of a failure screen: inside the guest layout when it rendered, otherwise on its own. */
function useFailureFrame(): {
  readonly locale: Locale
  readonly hasLayout: boolean
  readonly pathname: string
} {
  const { pathname, lang, hasLayout } = useRouterState({
    select: (state) => ({
      pathname: state.location.pathname,
      lang: langOf(state.location.search),
      hasLayout: state.matches.some(
        (match) =>
          match.routeId === GUEST_ROUTE_ID && match.status === 'success',
      ),
    }),
  })
  // The server cannot see the browser's languages: it draws English, and the browser corrects it after hydration.
  const [browserLanguages, setBrowserLanguages] = useState<
    readonly string[] | undefined
  >(undefined)
  useEffect(() => setBrowserLanguages(navigator.languages), [])
  return {
    locale: localeForFailure(lang, browserLanguages),
    hasLayout,
    pathname,
  }
}

function Framed({
  locale,
  hasLayout,
  children,
}: {
  readonly locale: Locale
  readonly hasLayout: boolean
  readonly children: ReactNode
}) {
  // Inside the layout the frame and the page's language are already there; on its own the screen brings both.
  if (hasLayout) return <>{children}</>
  return (
    <PageShell variant="guest" locale={locale} brand={PROPERTY_BRAND}>
      {children}
    </PageShell>
  )
}

function ErrorBody({ onRetry }: { readonly onRetry: () => void }) {
  const t = useT(routeFailureMessages)
  return (
    <Stack gap="md">
      <Heading level={1} kicker={t('errorKicker')}>
        {t('errorTitle')}
      </Heading>
      <Lede>{t('errorText')}</Lede>
      <div>
        <Button variant="primary" onClick={onRetry}>
          {t('retryButton')}
        </Button>
      </div>
    </Stack>
  )
}

/** A guest page's loader or render failed: plain words and a retry. */
export function GuestRouteError({ reset }: ErrorComponentProps) {
  const router = useRouter()
  const { locale, hasLayout } = useFailureFrame()
  const retry = async () => {
    reset()
    await router.invalidate()
  }
  return (
    <Framed locale={locale} hasLayout={hasLayout}>
      <ErrorBody onRetry={() => void retry()} />
    </Framed>
  )
}

function NotFoundBody({ stayPath }: { readonly stayPath: string | null }) {
  const t = useT(routeFailureMessages)
  return (
    <Stack gap="md">
      <Heading level={1} kicker={t('notFoundKicker')}>
        {t('notFoundTitle')}
      </Heading>
      <Lede>{t('notFoundText')}</Lede>
      {stayPath === null ? null : (
        <div>
          <LinkButton href={stayPath} variant="primary">
            {t('homeButton')}
          </LinkButton>
        </div>
      )}
    </Stack>
  )
}

/** An address under a stay link that is not a page. */
export function GuestNotFound() {
  const { locale, hasLayout, pathname } = useFailureFrame()
  return (
    <Framed locale={locale} hasLayout={hasLayout}>
      <NotFoundBody stayPath={guestStayPathOf(pathname)} />
    </Framed>
  )
}
