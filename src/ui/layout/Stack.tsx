// Spacing between blocks without margins on the blocks themselves.
import type { ReactNode } from 'react'
import { cx } from '../class-names'

export type Space = '2xs' | 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl'

export interface StackProps {
  readonly gap?: Space
  readonly as?: 'div' | 'section' | 'form' | 'ul' | 'ol'
  /** Narrow centred column for short pages such as sign-in. */
  readonly isNarrow?: boolean
  /** The id of the heading that names this block (for a <section>). */
  readonly labelledBy?: string
  readonly className?: string
  readonly children: ReactNode
}

/** Children one under another. */
export function Stack({
  gap = 'md',
  as: Tag = 'div',
  isNarrow = false,
  labelledBy,
  className,
  children,
}: StackProps) {
  return (
    <Tag
      aria-labelledby={labelledBy}
      className={cx(
        'ui-stack',
        `ui-gap-${gap}`,
        isNarrow && 'ui-narrow',
        className,
      )}
    >
      {children}
    </Tag>
  )
}

export interface ClusterProps {
  readonly gap?: Space
  readonly align?: 'start' | 'center' | 'baseline' | 'end'
  readonly justify?: 'start' | 'between' | 'end'
  readonly className?: string
  readonly children: ReactNode
}

/** Children side by side, wrapping onto new lines when there is no room (button rows, pill groups). */
export function Cluster({
  gap = 'sm',
  align = 'center',
  justify = 'start',
  className,
  children,
}: ClusterProps) {
  return (
    <div
      className={cx(
        'ui-cluster',
        `ui-gap-${gap}`,
        `ui-cluster--align-${align}`,
        `ui-cluster--justify-${justify}`,
        className,
      )}
    >
      {children}
    </div>
  )
}
