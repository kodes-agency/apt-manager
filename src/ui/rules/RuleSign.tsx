// A house rule as a sign: a line picture in a ring. `forbidden` is struck through in terracotta ("No smoking
// inside"); `asked` is plain pine ("Quiet after 22:00"). Always decorative (aria-hidden): the rule's title, written
// by the owner, carries the meaning.
import type { ReactNode } from 'react'
import { cx } from '../class-names'

export type RuleSignName =
  | 'smoking'
  | 'party'
  | 'shoes'
  | 'pets'
  | 'flame'
  | 'quiet'
  | 'guests'
  | 'rubbish'
  | 'key'
  | 'window'
  | 'clock'
  | 'info'

export type RuleSignKind = 'forbidden' | 'asked'

// Drawn on the icons' 24-unit grid.
const PICTURES: Readonly<Record<RuleSignName, ReactNode>> = {
  smoking: (
    <>
      <rect x="2" y="12.5" width="15" height="4" rx="1" />
      <path d="M6.5 12.5v4M20 12.5v4M19 9c0-2.2-1.6-2.3-1.6-4.7" />
    </>
  ),
  party: (
    <>
      <path d="M9 17.5V6.2l10-2.2v11.5" />
      <circle cx="6.5" cy="17.5" r="2.5" />
      <circle cx="16.5" cy="15.5" r="2.5" />
    </>
  ),
  shoes: (
    <>
      <path d="M2.5 7.5V18h19v-1.4c0-1.5-1.1-2.5-2.9-3l-3.4-.9-4.7-4.4-1.9 1.9c-1.8 0-3.9-.8-6.1-2.7z" />
      <path d="M2.5 15.2h18.6M12.3 10.7l-1.4 1.4M14.6 12.5l-1.4 1.4" />
    </>
  ),
  pets: (
    <>
      <circle cx="6.3" cy="11" r="1.6" />
      <circle cx="9.8" cy="6.8" r="1.6" />
      <circle cx="14.2" cy="6.8" r="1.6" />
      <circle cx="17.7" cy="11" r="1.6" />
      <path d="M12 12.2c-2.6 0-4.8 2.3-4.8 4.6 0 1.5 1.1 2.4 2.5 2.4.9 0 1.5-.4 2.3-.4s1.4.4 2.3.4c1.4 0 2.5-.9 2.5-2.4 0-2.3-2.2-4.6-4.8-4.6z" />
    </>
  ),
  flame: (
    <path d="M12.5 3.5c.5 3-4.3 5.2-4.3 9.7a3.8 3.8 0 0 0 7.6 0c0-1.7-.7-2.8-1.7-3.8-.1 1.3-.7 2-1.5 2.4.5-3-.1-6.3-.1-8.3z" />
  ),
  quiet: <path d="M19.5 14.2A8 8 0 0 1 9.8 4.5a8 8 0 1 0 9.7 9.7z" />,
  guests: (
    <>
      <circle cx="9" cy="8.5" r="3" />
      <path d="M3.5 19c.6-3.2 2.7-5 5.5-5s4.9 1.8 5.5 5" />
      <circle cx="16.8" cy="9.7" r="2.3" />
      <path d="M16.8 14.3c2.1 0 3.5 1.5 3.9 4.2" />
    </>
  ),
  rubbish: (
    <path d="M5 7.5h14M9.5 7.5V5.2h5v2.3M6.8 7.5l.8 11.5h8.8l.8-11.5M10.2 11v5M13.8 11v5" />
  ),
  key: (
    <>
      <circle cx="8" cy="15.5" r="3.5" />
      <path d="M10.5 13 19 4.5M15.5 8l2.5 2.5" />
    </>
  ),
  window: (
    <>
      <rect x="4.5" y="4" width="15" height="16" rx="1" />
      <path d="M12 4v16M4.5 12h15" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 11v5.5M12 7.6v.1" />
    </>
  ),
}

export interface RuleSignProps {
  readonly name: RuleSignName
  readonly kind: RuleSignKind
  readonly size?: 'sm' | 'md'
  readonly className?: string
}

export function RuleSign({
  name,
  kind,
  size = 'md',
  className,
}: RuleSignProps) {
  const picture = PICTURES[name]
  return (
    <svg
      className={cx(
        'ui-rule-sign',
        `ui-rule-sign--${kind}`,
        size === 'sm' && 'ui-rule-sign--sm',
        className,
      )}
      viewBox="0 0 48 48"
      aria-hidden="true"
      focusable="false"
    >
      <circle className="ui-rule-sign__ring" cx="24" cy="24" r="22" />
      {kind === 'forbidden' ? (
        <path className="ui-rule-sign__bar" d="M8.5 8.5l31 31" />
      ) : null}
      <g transform="translate(10.2 10.2) scale(1.15)">
        {/* The picture sits over the strike with a halo in the background colour, so the strike never hides it. */}
        {kind === 'forbidden' ? (
          <g className="ui-rule-sign__halo">{picture}</g>
        ) : null}
        <g className="ui-rule-sign__picture">{picture}</g>
      </g>
    </svg>
  )
}
