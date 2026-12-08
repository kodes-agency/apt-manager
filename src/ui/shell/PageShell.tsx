// The frame of every page: skip link, masthead, main, colophon. `guest` is the welcome book (one reading column,
// a sheet on a desk on wide screens); `admin` is the owner's ledger (wide, dense, tabbed navigation).
import type { ReactNode } from 'react'
import { cx } from '../class-names'
import { LOCALE_TAGS, translator } from '../i18n'
import type { Locale } from '../i18n'
import { LocaleProvider } from '../locale'
import { uiMessages } from '../messages'

export type ShellVariant = 'guest' | 'admin'

export interface PageShellProps {
  readonly variant: ShellVariant
  readonly locale?: Locale
  /** The property's name. */
  readonly brand: ReactNode
  /** A short line under or beside the brand: the apartment for guests, "Ledger" for the owner. */
  readonly brandNote?: ReactNode
  /** Usually a <LanguageSwitch />. */
  readonly languageSwitch?: ReactNode
  /** Links for the main navigation; the shell wraps them in a labelled <nav>. */
  readonly nav?: ReactNode
  readonly navLabel?: string
  /** Admin: a quiet line such as when the last sync ran. */
  readonly status?: ReactNode
  readonly footer?: ReactNode
  readonly children: ReactNode
}

export function PageShell({
  variant,
  locale = 'en',
  brand,
  brandNote,
  languageSwitch,
  nav,
  navLabel = 'Main',
  status,
  footer,
  children,
}: PageShellProps) {
  const t = translator(uiMessages, locale)
  return (
    <LocaleProvider locale={locale}>
      <div
        className={cx('ui-shell', `ui-shell--${variant}`)}
        lang={LOCALE_TAGS[locale]}
      >
        <a className="ui-skip-link" href="#main">
          {t('skipToContent')}
        </a>
        <div className="ui-shell__page">
          <header className="ui-shell__header">
            <div className="ui-shell__masthead">
              <p className="ui-shell__brand">
                <span className="ui-shell__brand-name">{brand}</span>
                {brandNote ? (
                  <span className="ui-shell__brand-note">{brandNote}</span>
                ) : null}
              </p>
              {languageSwitch ? (
                <div className="ui-shell__tools">{languageSwitch}</div>
              ) : null}
              {status ? <p className="ui-shell__status">{status}</p> : null}
            </div>
            {nav ? (
              <nav className="ui-shell__nav" aria-label={navLabel}>
                {nav}
              </nav>
            ) : null}
          </header>
          <main id="main" className="ui-shell__main" tabIndex={-1}>
            {children}
          </main>
          {footer ? (
            <footer className="ui-shell__footer">{footer}</footer>
          ) : null}
        </div>
      </div>
    </LocaleProvider>
  )
}
