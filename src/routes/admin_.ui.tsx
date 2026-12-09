// The component gallery (/admin/ui): every part of the design system in its states, in English and Bulgarian,
// for visual checks and the screenshot test (test/e2e/ui-gallery.e2e.test.ts). Owner only, and outside the admin
// layout so it can show either shell: ?shell=guest|admin, ?lang=en|bg.
import { createFileRoute } from '@tanstack/react-router'
import { LanguageSwitch, PageShell, Stack, isLocale } from '#/ui'
import type { Locale, ShellVariant } from '#/ui'
import { requireOwner } from './admin/-owner-status'
import { GalleryIntro } from './-ui-gallery/GalleryIntro'
import { TypeSection } from './-ui-gallery/TypeSection'
import { ActionSection } from './-ui-gallery/ActionSection'
import { FormSection } from './-ui-gallery/FormSection'
import { FeedbackSection } from './-ui-gallery/FeedbackSection'
import { GuestSection } from './-ui-gallery/GuestSection'
import { LedgerSection } from './-ui-gallery/LedgerSection'
import { PROPERTY_BRAND, PROPERTY_CITY } from '#/shared/brand'

interface GallerySearch {
  readonly shell?: ShellVariant
  readonly lang?: Locale
}

export const Route = createFileRoute('/admin_/ui')({
  // Optional, so an address without them is not rewritten (and the sign-in redirect comes first).
  validateSearch: (search: Record<string, unknown>): GallerySearch => ({
    ...(search.shell === 'guest' || search.shell === 'admin'
      ? { shell: search.shell }
      : {}),
    ...(isLocale(search.lang) ? { lang: search.lang } : {}),
  }),
  beforeLoad: ({ location }) => requireOwner(location.pathname),
  head: () => ({
    meta: [
      { title: 'Design system · admin' },
      { name: 'robots', content: 'noindex' },
    ],
  }),
  component: Gallery,
})

function Gallery() {
  const search = Route.useSearch()
  const shell = search.shell ?? 'admin'
  const lang = search.lang ?? 'en'
  const hrefFor = (next: { shell?: ShellVariant; lang?: Locale }) =>
    `/admin/ui?shell=${next.shell ?? shell}&lang=${next.lang ?? lang}`
  return (
    <PageShell
      variant={shell}
      locale={lang}
      brand={PROPERTY_BRAND}
      brandNote={shell === 'admin' ? 'Ledger' : 'Apartment 2 · Апартамент 2'}
      navLabel="Gallery"
      nav={
        shell === 'admin' ? (
          <>
            <a href="/admin">Overview</a>
            <a href={hrefFor({ shell: 'admin' })} aria-current="page">
              Design system
            </a>
          </>
        ) : undefined
      }
      status={
        shell === 'admin'
          ? 'Beds24 pull 2 min ago · reconciler 4 min ago'
          : undefined
      }
      languageSwitch={
        <LanguageSwitch
          current={lang}
          hrefFor={(locale) => hrefFor({ lang: locale })}
        />
      }
      footer={
        shell === 'guest'
          ? `${PROPERTY_BRAND} · ${PROPERTY_CITY.en} · Printed for your stay`
          : 'Design system gallery · owner only'
      }
    >
      <Stack gap="2xl">
        <GalleryIntro
          shell={shell}
          guestHref={hrefFor({ shell: 'guest' })}
          adminHref={hrefFor({ shell: 'admin' })}
        />
        <TypeSection />
        <ActionSection />
        <FormSection />
        <FeedbackSection />
        <GuestSection />
        <LedgerSection />
      </Stack>
    </PageShell>
  )
}
