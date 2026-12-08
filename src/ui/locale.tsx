// The page's language for every component below it. PageShell provides it; components read it with useLocale.
import { createContext, useContext, useMemo } from 'react'
import type { ReactNode } from 'react'
import { DEFAULT_LOCALE, translator } from './i18n'
import type { Catalogue, Locale, Messages, Translate } from './i18n'

const LocaleContext = createContext<Locale>(DEFAULT_LOCALE)

interface LocaleProviderProps {
  readonly locale: Locale
  readonly children: ReactNode
}

export function LocaleProvider({ locale, children }: LocaleProviderProps) {
  return <LocaleContext value={locale}>{children}</LocaleContext>
}

export function useLocale(): Locale {
  return useContext(LocaleContext)
}

/** `t` for a page's catalogue in the current language: `const t = useT(messages)`. */
export function useT<TMessages extends Messages>(
  catalogue: Catalogue<TMessages>,
): Translate<TMessages> {
  const locale = useLocale()
  return useMemo(() => translator(catalogue, locale), [catalogue, locale])
}
