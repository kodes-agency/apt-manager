// Gallery frames: a section per family of components, and a labelled specimen inside it. BothLanguages renders
// its content once per language with the language set, so the Bulgarian text gets Bulgarian components too.
import { useId } from 'react'
import type { ReactNode } from 'react'
import {
  Heading,
  LOCALES,
  LOCALE_NAMES,
  LOCALE_TAGS,
  LocaleProvider,
} from '#/ui'
import type { Locale } from '#/ui'

interface GallerySectionProps {
  readonly title: string
  readonly kicker: string
  readonly children: ReactNode
}

export function GallerySection({
  title,
  kicker,
  children,
}: GallerySectionProps) {
  const id = useId()
  return (
    <section
      className="ui-stack ui-gap-lg gallery-section"
      aria-labelledby={id}
    >
      <Heading level={2} size="lg" id={id} kicker={kicker}>
        {title}
      </Heading>
      {children}
    </section>
  )
}

interface SpecimenProps {
  readonly name: string
  readonly children: ReactNode
}

export function Specimen({ name, children }: SpecimenProps) {
  return (
    <figure className="gallery-specimen">
      <figcaption className="gallery-specimen__name">{name}</figcaption>
      <div className="gallery-specimen__body">{children}</div>
    </figure>
  )
}

export function BothLanguages({
  children,
}: {
  readonly children: (locale: Locale) => ReactNode
}) {
  return (
    <div className="gallery-languages">
      {LOCALES.map((locale) => (
        <LocaleProvider key={locale} locale={locale}>
          <div className="gallery-language" lang={LOCALE_TAGS[locale]}>
            <p className="gallery-language__name">{LOCALE_NAMES[locale]}</p>
            {children(locale)}
          </div>
        </LocaleProvider>
      ))}
    </div>
  )
}
