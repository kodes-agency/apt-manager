// Country names in the page language. They come from the browser's own list (Intl.DisplayNames), after the first
// render: the server and the browser may not agree on a name, and a different text would break hydration. Until then
// the options show their codes.
import { useEffect, useMemo, useState } from 'react'
import type { SelectOption, Locale } from '#/ui'
import { LOCALE_TAGS } from '#/ui'
import type { CountryView } from '#/server/guest/check-in'

function namesOf(
  countries: readonly CountryView[],
  locale: Locale,
): ReadonlyMap<string, string> {
  try {
    const display = new Intl.DisplayNames([LOCALE_TAGS[locale]], {
      type: 'region',
    })
    return new Map(
      countries.map((country) => [
        country.code,
        display.of(country.code) ?? country.code,
      ]),
    )
  } catch {
    return new Map()
  }
}

export function useCountryOptions(
  countries: readonly CountryView[],
  locale: Locale,
): ReadonlyArray<SelectOption> {
  const [names, setNames] = useState<ReadonlyMap<string, string> | null>(null)
  useEffect(() => setNames(namesOf(countries, locale)), [countries, locale])
  return useMemo(() => {
    const options = countries.map((country) => ({
      value: country.code,
      label: names?.get(country.code) ?? country.code,
    }))
    return names === null
      ? options
      : [...options].sort((a, b) =>
          a.label.localeCompare(b.label, LOCALE_TAGS[locale]),
        )
  }, [countries, names, locale])
}
