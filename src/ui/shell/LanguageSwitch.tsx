// English and Bulgarian, each written in itself. Plain links (the page reloads in the chosen language), so it works
// before the page's scripts run and on the saved offline copy.
import { LOCALES, LOCALE_NAMES, LOCALE_TAGS, translator } from '../i18n'
import type { Locale } from '../i18n'
import { uiMessages } from '../messages'

export interface LanguageSwitchProps {
  readonly current: Locale
  /** The address of this page in another language, e.g. (locale) => `?lang=${locale}`. */
  readonly hrefFor: (locale: Locale) => string
}

export function LanguageSwitch({ current, hrefFor }: LanguageSwitchProps) {
  const t = translator(uiMessages, current)
  return (
    <nav className="ui-lang" aria-label={t('language')}>
      <ul className="ui-lang__list">
        {LOCALES.map((locale) => (
          <li key={locale}>
            <a
              className="ui-lang__link"
              href={hrefFor(locale)}
              hrefLang={LOCALE_TAGS[locale]}
              lang={LOCALE_TAGS[locale]}
              aria-current={locale === current ? 'true' : undefined}
            >
              {LOCALE_NAMES[locale]}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  )
}
