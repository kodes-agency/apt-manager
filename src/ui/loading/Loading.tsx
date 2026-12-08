// Waiting for data. LoadingText says so in words (and is announced); Skeleton sketches the shape of what is
// coming and says the same to screen readers.
import type { ReactNode } from 'react'
import { cx } from '../class-names'
import { useT } from '../locale'
import { uiMessages } from '../messages'

export function LoadingText({ children }: { readonly children?: ReactNode }) {
  const t = useT(uiMessages)
  return (
    <p className="ui-loading" role="status">
      {children ?? t('loading')}
    </p>
  )
}

export interface SkeletonProps {
  /** Lines of text to sketch. */
  readonly lines?: number
  /** Adds a heading-sized bar on top. */
  readonly hasHeading?: boolean
  readonly label?: string
}

export function Skeleton({
  lines = 3,
  hasHeading = false,
  label,
}: SkeletonProps) {
  const t = useT(uiMessages)
  return (
    <div className="ui-skeleton" role="status">
      <span className="ui-visually-hidden">{label ?? t('loading')}</span>
      {hasHeading ? (
        <span
          className="ui-skeleton__bar ui-skeleton__bar--heading"
          aria-hidden="true"
        />
      ) : null}
      {Array.from({ length: lines }, (_, index) => (
        <span
          key={index}
          className={cx(
            'ui-skeleton__bar',
            index === lines - 1 && 'ui-skeleton__bar--last',
          )}
          aria-hidden="true"
        />
      ))}
    </div>
  )
}
