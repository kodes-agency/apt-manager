// Headings: the large sizes in the display serif, the small ones in the sans. The level is the document outline; the size is how it looks. A kicker is the small
// gilt line above a heading ("Your stay", "Step 2"), kept in the same <hgroup>.
import type { ReactNode } from 'react'
import { cx } from '../class-names'

export type HeadingLevel = 1 | 2 | 3 | 4
export type HeadingSize = 'display' | 'xl' | 'lg' | 'md' | 'sm'

const DEFAULT_SIZE: Readonly<Record<HeadingLevel, HeadingSize>> = {
  1: 'xl',
  2: 'lg',
  3: 'md',
  4: 'sm',
}

export interface HeadingProps {
  readonly level: HeadingLevel
  readonly size?: HeadingSize
  readonly kicker?: ReactNode
  readonly id?: string
  readonly className?: string
  readonly children: ReactNode
}

export function Heading({
  level,
  size = DEFAULT_SIZE[level],
  kicker,
  id,
  className,
  children,
}: HeadingProps) {
  const Tag = `h${level}` as const
  const heading = (
    <Tag
      id={id}
      className={cx('ui-heading', `ui-heading--${size}`, !kicker && className)}
    >
      {children}
    </Tag>
  )
  if (!kicker) return heading
  return (
    <hgroup className={cx('ui-heading-group', className)}>
      <p className="ui-kicker">{kicker}</p>
      {heading}
    </hgroup>
  )
}
