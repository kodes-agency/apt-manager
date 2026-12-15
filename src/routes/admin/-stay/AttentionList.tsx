import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import type { StayListItem } from '#/server/admin/stays-work'
import { Icon } from '#/ui'
import { ATTENTION_WORDS, stayDates } from './status-words'

export interface AttentionListProps {
  readonly stays: readonly StayListItem[]
  readonly today: string
}

export function AttentionList({ stays, today }: AttentionListProps) {
  const [expanded, setExpanded] = useState(false)
  // Keep the calendar within reach without ever hiding a pinned overlap.
  const first = stays.filter((stay, index) => index < 3 || stay.statuses.pinned)
  const rest = stays.length - first.length
  return (
    <section className="attention" aria-labelledby="attention-heading">
      <h2 id="attention-heading">
        <Icon name="flag" /> Needs attention <span>{stays.length}</span>
      </h2>
      <ol id="attention-list" className="attention__list">
        {(expanded ? stays : first).map((stay) => (
          <li key={stay.id} data-pinned={stay.statuses.pinned || undefined}>
            <Link
              to="/admin/stays/$stayId"
              params={{ stayId: stay.id }}
              className="attention__link"
            >
              <strong>
                {stay.apartmentCode ?? 'Unassigned'} ·{' '}
                {stayDates(stay.arrivalOn, stay.departureOn, today)}
              </strong>
              <span>#{stay.shortId}</span>
              <div className="attention__reasons">
                {stay.statuses.pinned ? (
                  <b>Held code overlaps another stay</b>
                ) : null}
                {stay.statuses.attention.map((reason) => (
                  <span key={reason}>{ATTENTION_WORDS[reason]}</span>
                ))}
              </div>
              <Icon name="next" />
            </Link>
          </li>
        ))}
      </ol>
      {rest ? (
        <button
          type="button"
          className="attention__more"
          aria-controls="attention-list"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? 'Show fewer stays' : 'Show ' + rest + ' more'}
        </button>
      ) : null}
    </section>
  )
}
