// The frame of every page: skip link, masthead, navigation, main, footer. `guest` is a responsive page with tabs at
// the bottom edge on a phone; `admin` is wide and dense, with a rail on a laptop and tabs on a phone.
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
  /** A short line under or beside the brand: the city for guests, "Owner" for the admin. */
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
  const identity = (
    <p className="ui-shell__brand">
      <span className="ui-shell__brand-name">{brand}</span>
      {brandNote ? (
        <span className="ui-shell__brand-note">{brandNote}</span>
      ) : null}
    </p>
  )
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
              {variant === 'guest' ? (
                <div className="ui-shell__identity">
                  <svg
                    className="ui-shell__mark"
                    viewBox="0 0 36 44"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    aria-hidden="true"
                  >
                    <path d="M2 41V18a16 16 0 0 1 32 0v23H2Zm4 0V18a12 12 0 0 1 24 0v23M6 18h24M10 41V18m16 0v23M18 6v12m-10-7 10 7 10-7" />
                    <path d="m11 37 7-4 7 4M18 18v15" />
                    <circle
                      cx="15"
                      cy="27"
                      r="1"
                      fill="currentColor"
                      stroke="none"
                    />
                  </svg>
                  {identity}
                </div>
              ) : (
                identity
              )}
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
