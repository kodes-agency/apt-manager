// The admin navigation. The four pages the owner opens every day are always in view; the rest sit behind "More" on
// a phone (a small sheet above the tab bar) and are simply listed on a laptop's rail, where the button is hidden.
// Where each part sits is decided in src/ui/shell/shell.css.
import { Link, useLocation } from '@tanstack/react-router'
import { useEffect, useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Icon, VisuallyHidden } from '#/ui'
import type { IconName } from '#/ui'

const MORE_PATHS = [
  '/admin/activity',
  '/admin/guides',
  '/admin/settings',
  '/admin/security',
  '/admin/notifications',
]

export interface AdminNavProps {
  readonly urgentAlerts: number
  readonly openProblems: number
  /** The sign-out button, last in "More". */
  readonly signOut: ReactNode
}

function Badge({
  count,
  what,
}: {
  readonly count: number
  readonly what: string
}) {
  if (count <= 0) return null
  return (
    <span className="ops-badge">
      {count}
      <VisuallyHidden> {what}</VisuallyHidden>
    </span>
  )
}

function Label({
  icon,
  children,
}: {
  readonly icon: IconName
  readonly children: ReactNode
}) {
  return (
    <>
      <Icon name={icon} />
      <span>{children}</span>
    </>
  )
}

export function AdminNav({
  urgentAlerts,
  openProblems,
  signOut,
}: AdminNavProps) {
  const { pathname } = useLocation()
  const [isOpen, setIsOpen] = useState(false)
  const moreId = useId()
  const more = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const isInMore = MORE_PATHS.some((path) => pathname.startsWith(path))

  // Going to another page closes the sheet.
  useEffect(() => setIsOpen(false), [pathname])

  // So does a tap anywhere else, and Escape (which hands focus back to the button).
  useEffect(() => {
    if (!isOpen) return undefined
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !more.current?.contains(event.target))
        setIsOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setIsOpen(false)
      button.current?.focus()
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [isOpen])

  return (
    <>
      <ul className="ui-shell__nav-primary">
        <li>
          <Link
            to="/admin"
            activeOptions={{ exact: true }}
            data-section={pathname.startsWith('/admin/stays/') ? '' : undefined}
          >
            <Label icon="bed">Stays</Label>
          </Link>
        </li>
        <li>
          <Link to="/admin/alerts">
            <Label icon="bell">Alerts</Label>
            <Badge count={urgentAlerts} what="urgent open" />
          </Link>
        </li>
        <li>
          <Link to="/admin/problems">
            <Label icon="tool">Problems</Label>
            <Badge count={openProblems} what="open" />
          </Link>
        </li>
        <li>
          <Link to="/admin/esti">
            <Label icon="shield">ЕСТИ</Label>
          </Link>
        </li>
      </ul>
      <div
        className="ui-shell__more"
        ref={more}
        data-open={isOpen ? '' : undefined}
      >
        <button
          type="button"
          ref={button}
          className="ui-shell__more-button"
          aria-expanded={isOpen}
          aria-controls={moreId}
          data-current={isInMore ? '' : undefined}
          onClick={() => setIsOpen((wasOpen) => !wasOpen)}
        >
          <Label icon="more">More</Label>
        </button>
        <ul id={moreId} className="ui-shell__nav-more">
          <li>
            <Link to="/admin/activity">
              <Label icon="history">Guest activity</Label>
            </Link>
          </li>
          <li>
            <Link to="/admin/notifications">
              <Label icon="phone">Notifications</Label>
            </Link>
          </li>
          <li>
            <Link to="/admin/guides">
              <Label icon="book">Guides</Label>
            </Link>
          </li>
          <li>
            <Link to="/admin/settings">
              <Label icon="gear">Settings</Label>
            </Link>
          </li>
          <li>
            <Link to="/admin/security">
              <Label icon="lock">Security</Label>
            </Link>
          </li>
          <li>{signOut}</li>
        </ul>
      </div>
    </>
  )
}
