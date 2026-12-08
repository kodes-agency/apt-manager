// Line icons drawn for the system: 24-unit grid, 1.75 stroke, current colour. Always decorative (aria-hidden):
// the meaning is in the text next to them.
import type { ReactNode } from 'react'

export type IconName =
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
  | 'close'
  | 'arrow'
  | 'chevron'

const PATHS: Readonly<Record<IconName, ReactNode>> = {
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
