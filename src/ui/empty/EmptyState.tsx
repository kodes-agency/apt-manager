// Nothing here yet: a blank page of the book with a sentence on what will appear and, if useful, what to do.
import type { ReactNode } from 'react'
import { Heading } from '../text/Heading'
import type { HeadingLevel } from '../text/Heading'

export interface EmptyStateProps {
  readonly title: ReactNode
  readonly titleLevel?: HeadingLevel
  readonly children?: ReactNode
  readonly action?: ReactNode
}

export function EmptyState({
  title,
  titleLevel = 2,
  children,
  action,
}: EmptyStateProps) {
  return (
    <div className="ui-empty">
      <svg
        className="ui-empty__art"
        viewBox="0 0 120 72"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
      >
        <path d="M60 14c-12-7-30-8-48-4v52c18-4 36-3 48 4 12-7 30-8 48-4V10c-18-4-36-3-48 4z" />
        <path d="M60 14v52" />
        <path className="ui-empty__ribbon" d="M86 9v26l5-5 5 5V10" />
        <path d="M22 24c9-1.6 18-1.2 28 1M22 33c9-1.6 18-1.2 28 1M70 25c6-1.6 10-1.8 12-1.8" />
      </svg>
      <Heading level={titleLevel} size="md">
        {title}
      </Heading>
      {children ? <div className="ui-empty__text">{children}</div> : null}
      {action ? <div className="ui-empty__action">{action}</div> : null}
    </div>
  )
}
