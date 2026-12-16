// Line icons drawn for the system: 24-unit grid, 1.75 stroke, current colour. Always decorative (aria-hidden):
// the meaning is in the text next to them.
import type { ReactNode } from 'react'

export type IconName =
  | 'photo'
  | 'expand'
  | 'plus'
  | 'edit'
  | 'trash'
  | 'view'
  | 'steps'
  | 'history'
  | 'phone'
  | 'search'
  | 'calendar'
  | 'arrive'
  | 'depart'
  | 'refresh'
  | 'next'
  | 'previous'
  | 'globe'
  | 'location'
  | 'clock'
  | 'info'
  | 'check'
  | 'warning'
  | 'danger'
  | 'link'
  | 'person'
  | 'key'
  | 'ledger'
  | 'flag'
  | 'copy'
  | 'wifi'
  | 'qr'
  | 'close'
  | 'arrow'
  | 'chevron'
  | 'home'
  | 'id'
  | 'bed'
  | 'bell'
  | 'tool'
  | 'shield'
  | 'book'
  | 'gear'
  | 'lock'
  | 'more'
  | 'exit'

const PATHS: Readonly<Record<IconName, ReactNode>> = {
  photo: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="3" />
      <circle cx="8.5" cy="9" r="1.5" />
      <path d="m3.5 17 4-4.2 3.2 3.1 5.2-6 5.1 5.4" />
    </>
  ),
  expand: <path d="M4 10V4h6M14 4h6v6M20 14v6h-6M10 20H4v-6" />,
  plus: <path d="M12 4v16M4 12h16" />,
  edit: <path d="m4 20 1-5L16.3 3.7a2.8 2.8 0 0 1 4 4L9 19l-5 1ZM14 6l4 4" />,
  trash: <path d="M3.5 6h17M9 5V3h6v2M6 6l1 14h10l1-14M10 10v6m4-6v6" />,
  view: (
    <>
      <path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  steps: (
    <>
      <path d="M5 8v8m5-11h10M10 19h10" />
      <circle cx="5" cy="5" r="2" />
      <circle cx="5" cy="19" r="2" />
    </>
  ),
  history: <path d="M3 11a9 9 0 1 1 1.7 6M3 5.5V11h5.5M12 7v5l3 2" />,
  phone: (
    <>
      <rect x="5.5" y="2" width="13" height="20" rx="3" />
      <path d="M10 18.5h4M10 5h4" />
    </>
  ),
  search: (
    <>
      <circle cx="10.5" cy="10.5" r="7" />
      <path d="m16 16 5 5" />
    </>
  ),
  calendar: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="3" />
      <path d="M7.5 3v4M16.5 3v4M3 10h18M8 14h2M14 14h2M8 17.5h2" />
    </>
  ),
  arrive: (
    <path d="M11 4h7a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-7M3 12h12m-5-5 5 5-5 5" />
  ),
  depart: (
    <path d="M13 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h7M9 12h12m-5-5 5 5-5 5" />
  ),
  refresh: (
    <path d="M20 5v5h-5M4 19v-5h5m-4.8-4a8 8 0 0 1 15-2l.8 2m-.2 4a8 8 0 0 1-15 2L4 14" />
  ),
  next: <path d="m9 5 7 7-7 7" />,
  previous: <path d="m15 5-7 7 7 7" />,
  wifi: (
    <>
      <path d="M2 8a15 15 0 0 1 20 0M5.5 11.6a10 10 0 0 1 13 0M9 15.2a5 5 0 0 1 6 0" />
      <circle cx="12" cy="18.5" r="1" fill="currentColor" />
    </>
  ),
  qr: (
    <>
      <path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h4m-7 0v4h3m4 0h-.1M21 14h-.1" />
    </>
  ),
  globe: (
    <>
      <circle cx="12" cy="12" r="9.5" />
      <ellipse cx="12" cy="12" rx="4" ry="9.5" />
      <path d="M3 12h18" />
    </>
  ),
  location: (
    <>
      <path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z" />
      <circle cx="12" cy="10" r="2.8" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9.5" />
      <path d="M12 6v6l4 2" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5.5M12 7.6v.1" />
    </>
  ),
  check: <path d="M5 12.5l4.2 4.2L19 7" />,
  warning: (
    <>
      <path d="M12 3.8 21 19.5H3z" />
      <path d="M12 10v4.4M12 17v.1" />
    </>
  ),
  danger: (
    <>
      <path d="M8.3 3.5h7.4l5.3 5.3v7.4l-5.3 5.3H8.3L3 16.2V8.8z" />
      <path d="M9 9l6 6M15 9l-6 6" />
    </>
  ),
  link: (
    <>
      <path d="M10 14a4.2 4.2 0 0 0 6 0l3-3a4.2 4.2 0 0 0-6-6l-1 1" />
      <path d="M14 10a4.2 4.2 0 0 0-6 0l-3 3a4.2 4.2 0 0 0 6 6l1-1" />
    </>
  ),
  person: (
    <>
      <circle cx="12" cy="8" r="3.6" />
      <path d="M4.8 20c.9-3.6 3.7-5.6 7.2-5.6s6.3 2 7.2 5.6" />
    </>
  ),
  key: (
    <>
      <circle cx="8" cy="15" r="4" />
      <path d="M11 12l8.5-8.5M16 7l2.5 2.5M14 9l2 2" />
    </>
  ),
  ledger: (
    <>
      <path d="M6 3.5h10.5L19 6v14.5H6z" />
      <path d="M9 9h7M9 12.5h7M9 16h4.5" />
    </>
  ),
  flag: (
    <>
      <path d="M5.5 21V4" />
      <path d="M5.5 4.5h11l-2.2 4 2.2 4h-11" />
    </>
  ),
  copy: (
    <>
      <rect x="8.5" y="8.5" width="11" height="12" rx="1.5" />
      <path d="M15.5 8.5V5a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 5v10A1.5 1.5 0 0 0 6 16.5h2.5" />
    </>
  ),
  close: <path d="M6 6l12 12M18 6 6 18" />,
  arrow: <path d="M4.5 12h14M13 6.5l5.5 5.5-5.5 5.5" />,
  chevron: <path d="M6.5 9.5 12 15l5.5-5.5" />,
  home: (
    <>
      <path d="M4 11.2 12 4l8 7.2" />
      <path d="M6.2 9.6V20h11.6V9.6M10 20v-5.5h4V20" />
    </>
  ),
  id: (
    <>
      <rect x="3.5" y="5.5" width="17" height="13" rx="2.2" />
      <circle cx="9" cy="11" r="2" />
      <path d="M6 15.5c.6-1.4 1.7-2 3-2s2.4.6 3 2M14.5 10h3.5M14.5 13.5h3.5" />
    </>
  ),
  bed: (
    <>
      <path d="M3.5 18.5V6M3.5 15.5h17v3M20.5 15.5v-2.8a2.7 2.7 0 0 0-2.7-2.7H11v5.5" />
      <circle cx="7.2" cy="11.8" r="1.7" />
    </>
  ),
  bell: (
    <>
      <path d="M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 2h-14z" />
      <path d="M10.3 20.5a1.9 1.9 0 0 0 3.4 0M12 3.5v2" />
    </>
  ),
  tool: (
    <path d="M14.2 6.3a4 4 0 0 1 4.9-1.4l-2.6 2.6.9 2.1 2.1.9 2.6-2.6a4 4 0 0 1-5.5 4.6L8.5 20.6a2 2 0 0 1-2.9-2.9l8.1-8.1a4 4 0 0 1 .5-3.3z" />
  ),
  shield: (
    <>
      <path d="M12 3.5 19 6v5.6c0 4.2-2.8 7.3-7 8.9-4.2-1.6-7-4.7-7-8.9V6z" />
      <path d="M9 12l2.2 2.2L15.2 10" />
    </>
  ),
  book: (
    <>
      <path d="M5 4.5h9.5A3.5 3.5 0 0 1 18 8v11.5H8.5A3.5 3.5 0 0 1 5 16z" />
      <path d="M5 16a3.5 3.5 0 0 1 3.5-3.5H18M9 8.5h5" />
    </>
  ),
  gear: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 3.5v2.3M12 18.2v2.3M3.5 12h2.3M18.2 12h2.3M6 6l1.6 1.6M16.4 16.4 18 18M18 6l-1.6 1.6M7.6 16.4 6 18" />
    </>
  ),
  lock: (
    <>
      <rect x="5.5" y="10.5" width="13" height="9.5" rx="2" />
      <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5M12 14.5v2" />
    </>
  ),
  more: (
    <>
      <circle cx="5.5" cy="12" r="1.2" />
      <circle cx="12" cy="12" r="1.2" />
      <circle cx="18.5" cy="12" r="1.2" />
    </>
  ),
  exit: (
    <>
      <path d="M10 4.5H6A1.5 1.5 0 0 0 4.5 6v12A1.5 1.5 0 0 0 6 19.5h4" />
      <path d="M10 12h9.5M16 8.5l3.5 3.5-3.5 3.5" />
    </>
  ),
}

interface IconProps {
  readonly name: IconName
  readonly className?: string
}

export function Icon({ name, className }: IconProps) {
  return (
    <svg
      className={className ? `ui-icon ${className}` : 'ui-icon'}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {PATHS[name]}
    </svg>
  )
}
