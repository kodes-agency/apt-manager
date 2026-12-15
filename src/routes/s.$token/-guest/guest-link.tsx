// Links between the guest pages. Each is a full page load (`reloadDocument`): the service worker then answers it
// network first and keeps a copy for offline use (public/sw.js), which a client-side navigation would bypass. Never
// preloaded: opening the access page counts as showing the code (first_shown_at), so a hover must not open it.
import { Link } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { buttonClassName } from '#/ui'
import type { ButtonLook, Locale } from '#/ui'

export type GuestPath =
  '/s/$token' | '/s/$token/access' | '/s/$token/check-in' | '/s/$token/report'

export interface GuestLinkProps {
  readonly to: GuestPath
  readonly token: string
  /** The guest's language choice, kept in the address; absent means "from the browser". */
  readonly lang: Locale | undefined
  readonly hash?: string
  readonly look?: ButtonLook
  readonly children: ReactNode
}

export function GuestLink({
  to,
  token,
  lang,
  look,
  hash,
  children,
}: GuestLinkProps) {
  return (
    <Link
      to={to}
      params={{ token }}
      hash={hash}
      search={lang === undefined ? {} : { lang }}
      activeOptions={{ exact: true }}
      reloadDocument
      preload={false}
      className={look ? buttonClassName(look) : undefined}
    >
      {children}
    </Link>
  )
}
