// A sheet of paper laid on the page. `sheet` is raised (the main surface for a block of content), `inset` is
// pressed into the page (secondary groups, admin side panels), `plain` only frames.
import { useId } from 'react'
import type { ReactNode } from 'react'
import { cx } from '../class-names'
import { Heading } from '../text/Heading'
import type { HeadingLevel } from '../text/Heading'

export type CardTone = 'sheet' | 'inset' | 'plain'
export type CardPadding = 'sm' | 'md' | 'lg'

export interface CardProps {
  readonly as?: 'section' | 'article' | 'aside' | 'div'
  readonly tone?: CardTone
  readonly padding?: CardPadding
  /** A heading at the top; the card is labelled by it. */
  readonly title?: ReactNode
  readonly titleLevel?: HeadingLevel
  readonly kicker?: ReactNode
  /** Small actions at the top right, beside the title. */
  readonly actions?: ReactNode
  readonly className?: string
  readonly children: ReactNode
}

export function Card({
  as: Tag = 'section',
  tone = 'sheet',
  padding = 'md',
  title,
  titleLevel = 2,
  kicker,
  actions,
  className,
  children,
}: CardProps) {
  const titleId = useId()
  return (
    <Tag
      className={cx(
        'ui-card',
        `ui-card--${tone}`,
        `ui-card--pad-${padding}`,
        className,
      )}
      aria-labelledby={title ? titleId : undefined}
    >
      {title || actions ? (
        <div className="ui-card__head">
          {title ? (
            <Heading level={titleLevel} size="md" id={titleId} kicker={kicker}>
              {title}
            </Heading>
          ) : null}
          {actions ? <div className="ui-card__actions">{actions}</div> : null}
        </div>
      ) : null}
      <div className="ui-card__body">{children}</div>
    </Tag>
  )
}
