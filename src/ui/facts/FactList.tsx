// Stay facts as a definition list. `leaders` runs a dotted line from term to value, like a book's table of
// contents (guest pages); `grid` lays facts out in columns with the value large (admin summaries); `stacked` puts
// each term over its value (long values such as addresses).
import type { ReactNode } from 'react'
import { cx } from '../class-names'

export interface Fact {
  readonly term: ReactNode
  readonly value: ReactNode
  /** Needed when the term is not a plain string. */
  readonly key?: string
}

export type FactLayout = 'leaders' | 'grid' | 'stacked'

export interface FactListProps {
  readonly facts: ReadonlyArray<Fact>
  readonly layout?: FactLayout
  readonly className?: string
}

export function FactList({
  facts,
  layout = 'leaders',
  className,
}: FactListProps) {
  return (
    <dl className={cx('ui-facts', `ui-facts--${layout}`, className)}>
      {facts.map((fact, index) => (
        <div
          className="ui-facts__item"
          key={fact.key ?? (typeof fact.term === 'string' ? fact.term : index)}
        >
          <dt className="ui-facts__term">{fact.term}</dt>
          <dd className="ui-facts__value">{fact.value}</dd>
        </div>
      ))}
    </dl>
  )
}
