// A guide text in the page's language. Each text holds English and Bulgarian; an empty one falls back to the other
// language (spec 3.5), and `lang` says which one is shown, so a screen reader reads it in the right voice.
import type { Locale } from '#/ui'

export interface GuideText {
  readonly en: string
  readonly bg: string
}

export interface LocalText {
  readonly text: string
  readonly lang: Locale
}

export function localText(text: GuideText, locale: Locale): LocalText {
  const other: Locale = locale === 'en' ? 'bg' : 'en'
  return text[locale].trim() !== ''
    ? { text: text[locale], lang: locale }
    : { text: text[other], lang: other }
}

/** A text block's paragraphs: a blank line starts a new one; a single line break stays inside it. */
export function paragraphsOf(body: string): string[] {
  return body
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph !== '')
}
