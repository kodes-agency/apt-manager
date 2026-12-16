// One guide as a page of the welcome book (decision 48): the category as a gilt kicker, the serif title with a rule
// under it, then the blocks. The guest page and the owner's preview render it the same way.
import { useId, useRef, useState } from 'react'
import { guidePictures, InlinePhoto, PhotoViewer } from './GuidePhotos'
import type { GuestGuide } from '#/server/guest/guides'
import { Heading, useLocale, useT } from '#/ui'
import type { HeadingLevel } from '#/ui'
import { CATEGORY_LABELS } from './categories'
import { guideMessages } from './guide-messages'
import { GuideBlockView } from './GuideBlocks'
import { localText } from './local-text'

export interface GuideViewProps {
  readonly guide: Pick<GuestGuide, 'title' | 'category' | 'blocks'>
  /** 1 on the guest page; 2 inside the owner's editor. */
  readonly photoUrl: (id: string) => string
  readonly titleLevel?: HeadingLevel
}

export function GuideView({ guide, photoUrl, titleLevel = 1 }: GuideViewProps) {
  const pictures = guidePictures(guide.blocks, photoUrl)
  const [selected, select] = useState<number | null>(null)
  // Mobile Safari does not focus a button on tap, so native dialog restoration
  // alone can leave keyboard or switch users at the top of the guide.
  const opener = useRef<HTMLButtonElement | null>(null)
  const photo = (id: string, step?: number) => {
    const key = step === undefined ? id : id + '-' + step
    const i = pictures.findIndex((entry) => entry.key === key)
    return i < 0 ? null : (
      <InlinePhoto
        key={pictures[i].src}
        pictures={pictures}
        index={i}
        open={(button) => {
          opener.current = button
          select(i)
        }}
      />
    )
  }
  const t = useT(guideMessages)
  const locale = useLocale()
  const titleId = useId()
  const title = localText(guide.title, locale)
  return (
    <article className="guide" aria-labelledby={titleId}>
      <header className="guide__head">
        <Heading
          level={titleLevel}
          size="xl"
          id={titleId}
          kicker={t(CATEGORY_LABELS[guide.category])}
        >
          <span lang={title.lang === locale ? undefined : title.lang}>
            {title.text}
          </span>
        </Heading>
      </header>
      <div className="guide__blocks">
        {guide.blocks.map((entry, index) => (
          <div
            key={entry.id}
            className="guide__block"
            data-type={entry.block.type}
          >
            <GuideBlockView
              block={entry.block}
              isOpening={index === 0}
              photo={(step) => photo(entry.id, step)}
            />
          </div>
        ))}
      </div>
      {selected !== null && pictures[selected] ? (
        <PhotoViewer
          pictures={pictures}
          index={selected}
          select={(next) => {
            select(next)
            if (next === null) opener.current?.focus({ preventScroll: true })
          }}
        />
      ) : null}
    </article>
  )
}
