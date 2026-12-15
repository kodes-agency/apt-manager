import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import type { StayListItem } from '#/server/admin/stays-work'
import { Icon, VisuallyHidden, formatDay } from '#/ui'
import {
  calendarSpan,
  changesOn,
  daySummary,
  stayLabel,
  weekOf,
} from './agenda'
import { stayDates } from './status-words'

interface Props {
  readonly today: string
  readonly codes: readonly string[]
  readonly stays: readonly StayListItem[]
}

function Room({
  stays,
  days,
  code,
  today,
}: {
  readonly stays: readonly StayListItem[]
  readonly days: readonly string[]
  readonly code: string
  readonly today: string
}) {
  const segments = stays.flatMap((s) => {
    if (s.apartmentCode !== code) return []
    const span = calendarSpan(s, days)
    return span ? [{ stay: s, ...span }] : []
  })
  return (
    <div className="agenda-room">
      <strong>{code}</strong>
      <div className="agenda-track">
        {segments.map(({ stay, start, length }) => {
          const label = stayLabel(stay, today)
          return (
            <Link
              key={stay.id}
              to="/admin/stays/$stayId"
              params={{ stayId: stay.id }}
              aria-label={label}
              title={label}
              data-start={start}
              data-length={length}
              className="agenda-visit"
            >
              <span>{stay.leadName ?? '#' + stay.shortId}</span>
            </Link>
          )
        })}
        {!segments.length ? (
          <span className="agenda-empty">No confirmed nights</span>
        ) : null}
      </div>
    </div>
  )
}

function DayStats({
  stays,
  day,
  today,
}: {
  readonly stays: readonly StayListItem[]
  readonly day: string
  readonly today: string
}) {
  const { arrivals, departures, overnight } = daySummary(stays, day)
  const changes = changesOn(stays, day)
  return (
    <div aria-live="polite">
      <div className="agenda-stats">
        <strong>{day === today ? 'Today' : formatDay(day, 'en')}</strong>
        <Link to="/admin/activity" className="agenda-activity">
          Activity <Icon name="next" />
        </Link>
        <span>
          <Icon name="arrive" />
          <b>{arrivals}</b>
          {arrivals === 1 ? 'arrival' : 'arrivals'}
        </span>
        <span>
          <Icon name="depart" />
          <b>{departures}</b>
          {departures === 1 ? 'departure' : 'departures'}
        </span>
        <span>
          <Icon name="bed" />
          <b>{overnight}</b>overnight
        </span>
      </div>
      {changes.length ? (
        <ul className="agenda-changes">
          {changes.map(({ stay, kind }) => (
            <li key={kind + stay.id}>
              <Link to="/admin/stays/$stayId" params={{ stayId: stay.id }}>
                <b>{stay.apartmentCode ?? 'TBD'}</b>
                <span>{kind}</span>
                <strong>{stay.leadName ?? '#' + stay.shortId}</strong>
                <Icon name="next" />
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

export function Agenda({ today, stays, codes }: Props) {
  const [week, move] = useState(0)
  const [index, select] = useState(0)
  const days = weekOf(today, week)
  const selected = days[index]
  function go(offset: number) {
    move(offset)
    select(0)
  }
  return (
    <section className="agenda" aria-label="Apartment calendar">
      <div className="agenda-top">
        <h2>
          <Icon name="calendar" />
          <span>{stayDates(days[0], days[6], today)}</span>
        </h2>
        <div className="agenda-controls">
          {week || index ? (
            <button type="button" onClick={() => go(0)}>
              Today
            </button>
          ) : null}
          <button
            type="button"
            disabled={!week}
            onClick={() => go(week - 1)}
            aria-label="Previous week"
          >
            <Icon name="previous" />
          </button>
          <button
            type="button"
            onClick={() => go(week + 1)}
            aria-label="Next week"
          >
            <Icon name="next" />
          </button>
        </div>
      </div>
      <div className="agenda-days">
        <span>Nights</span>
        {days.map((day, i) => (
          <button
            type="button"
            key={day}
            aria-pressed={i === index}
            aria-current={day === today ? 'date' : undefined}
            onClick={() => select(i)}
          >
            <small>{formatDay(day, 'en').slice(0, 3)}</small>{' '}
            <b>{Number(day.slice(-2))}</b>
            <VisuallyHidden>
              {' '}
              {formatDay(day, 'en', { withYear: true })
                .split(' ')
                .slice(2)
                .join(' ')}
            </VisuallyHidden>
          </button>
        ))}
      </div>
      {codes.map((code) => (
        <Room key={code} code={code} days={days} today={today} stays={stays} />
      ))}
      <DayStats stays={stays} day={selected} today={today} />
    </section>
  )
}
