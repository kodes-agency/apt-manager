// One guide as a page of the welcome book (decision 48): the category as a gilt kicker, the serif title with a rule
// under it, then the blocks. The guest page and the owner's preview render it the same way.
import { useId } from 'react'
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
  readonly titleLevel?: HeadingLevel
}

export function GuideView({ guide, titleLevel = 1 }: GuideViewProps) {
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
            <GuideBlockView block={entry.block} isOpening={index === 0} />
          </div>
        ))}
      </div>
    </article>
  )
}
