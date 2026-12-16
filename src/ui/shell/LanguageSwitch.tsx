// English and Bulgarian, each written in itself. Plain links (the page reloads in the chosen language), so it works
// before the page's scripts run and on the saved offline copy.
import { LOCALES, LOCALE_NAMES, LOCALE_TAGS, translator } from '../i18n'
import type { Locale } from '../i18n'
import { Icon } from '../icons'
import { uiMessages } from '../messages'

const SHORT_NAMES = { en: 'EN', bg: 'БГ' } as const

export interface LanguageSwitchProps {
  readonly current: Locale
  /** The address of this page in another language, e.g. (locale) => `?lang=${locale}`. */
  readonly hrefFor: (locale: Locale) => string
}

export function LanguageSwitch({ current, hrefFor }: LanguageSwitchProps) {
  const t = translator(uiMessages, current)
  return (
    <nav className="ui-lang" aria-label={t('language')}>
      <Icon name="globe" />
      <ul className="ui-lang__list">
        {LOCALES.map((locale) => (
          <li key={locale}>
            <a
              className="ui-lang__link"
              href={hrefFor(locale)}
              title={LOCALE_NAMES[locale]}
              aria-label={`${SHORT_NAMES[locale]} · ${LOCALE_NAMES[locale]}`}
              hrefLang={LOCALE_TAGS[locale]}
              lang={LOCALE_TAGS[locale]}
              aria-current={locale === current ? 'true' : undefined}
            >
              <span className="ui-lang__name">{LOCALE_NAMES[locale]}</span>
              <span className="ui-lang__short">{SHORT_NAMES[locale]}</span>
            </a>
          </li>
        ))}
      </ul>
    </nav>
  )
}
