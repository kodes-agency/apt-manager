// The guide as a guest sees it, in English or Bulgarian, drawn by the guest page's own components on the guest page's
// paper. A video block is left out, as on the guest page. Drafts preview the same way.
import { useState } from 'react'
import type { BlockDraft } from './draft'
import {
  Button,
  Cluster,
  LOCALES,
  LOCALE_NAMES,
  LOCALE_TAGS,
  LocaleProvider,
} from '#/ui'
import { ownerPhotoUrl } from './photo-upload'
import type { GuideEditorView } from '#/server/admin/guides-work'
import { GuideView } from '../../-guides/GuideView'
import type { Locale } from '#/ui'

export function GuidePreview({
  view,
  draft,
  onBack,
}: {
  readonly view: GuideEditorView
  readonly draft: BlockDraft | null
  readonly onBack: () => void
}) {
  const [locale, setLocale] = useState<Locale>('en')
  const blocks = view.blocks.flatMap((entry) => {
    const content =
      entry.id === draft?.id && draft.content ? draft.content : entry.content
    return content ? [{ id: entry.id, block: content }] : []
  })
  if (draft?.id === null && draft.content)
    blocks.push({ id: 'new', block: draft.content })
  return (
    <section className="guides-preview" aria-labelledby="guide-preview-heading">
      <Cluster gap="sm" justify="between" align="center">
        <h2 id="guide-preview-heading" className="ui-heading ui-heading--lg">
          Preview
        </h2>
        <div
          role="group"
          aria-label="Preview language"
          className="guides-preview__switch"
        >
          {LOCALES.map((option) => (
            <button
              key={option}
              type="button"
              className="guides-preview__lang"
              aria-pressed={option === locale}
              lang={LOCALE_TAGS[option]}
              onClick={() => setLocale(option)}
            >
              {LOCALE_NAMES[option]}
            </button>
          ))}
        </div>
      </Cluster>
      {draft ? (
        <p className="guides-preview__hint">
          {draft.content
            ? 'Preview includes your unsaved block.'
            : 'Finish this block to see your changes here.'}
        </p>
      ) : null}
      <div className="guides-preview__page" lang={LOCALE_TAGS[locale]}>
        <LocaleProvider locale={locale}>
          <GuideView
            guide={{
              title: view.guide.title,
              category: view.guide.category,
              blocks,
            }}
            photoUrl={(id) => ownerPhotoUrl(view.guide.id, id)}
            titleLevel={3}
          />
          {blocks.length === 0 ? (
            <p className="guides-hint">
              {locale === 'en'
                ? 'Add a block to see it here.'
                : 'Добавете блок, за да го видите тук.'}
            </p>
          ) : null}
        </LocaleProvider>
      </div>
      <Button
        className="guides-mobile-only"
        onClick={onBack}
        icon="edit"
        variant="secondary"
      >
        Back to editing
      </Button>
    </section>
  )
}
