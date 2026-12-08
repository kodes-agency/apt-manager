// "Needs attention" (product spec 3.7): each stay that needs the owner, with why in plain words. A held or
// unverified code whose window overlaps another stay is pinned at the top and marked.
import { Link } from '@tanstack/react-router'
import type { StayListItem } from '#/server/admin/stays-work'
import { Heading } from '#/ui'
import { ATTENTION_WORDS, stayDates } from './status-words'

export interface AttentionListProps {
  readonly stays: readonly StayListItem[]
  readonly today: string
}

export function AttentionList({ stays, today }: AttentionListProps) {
  return (
    <section className="attention" aria-labelledby="attention-heading">
      <Heading
        level={2}
        size="md"
        id="attention-heading"
        kicker={`${stays.length} to look at`}
      >
        Needs attention
      </Heading>
      <ol className="attention__list">
        {stays.map((stay) => (
          <li
            key={stay.id}
            className="attention__item"
            data-pinned={stay.statuses.pinned || undefined}
          >
            <Link
              to="/admin/stays/$stayId"
              params={{ stayId: stay.id }}
              className="attention__link"
            >
              <span className="attention__when">
                {stayDates(stay.arrivalOn, stay.departureOn, today)}
              </span>
              <span className="attention__where">
                {stay.apartmentCode ?? 'No apartment'} · #{stay.shortId}
              </span>
            </Link>
            {stay.statuses.pinned ? (
              <p className="attention__pin">Held code overlaps another stay</p>
            ) : null}
            <ul className="attention__reasons">
              {stay.statuses.attention.map((reason) => (
                <li key={reason}>{ATTENTION_WORDS[reason]}</li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
    </section>
  )
}
