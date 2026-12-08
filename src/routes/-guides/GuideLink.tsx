// A link to one guide of the stay. A full page load (`reloadDocument`), like the other guest page links, so the service
// worker answers it network first and keeps a copy for offline use (public/sw.js); never preloaded.
import { Link } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import type { Locale } from '#/ui'

export interface GuideLinkProps {
  readonly token: string
  readonly slug: string
  /** The guest's language choice, kept in the address; absent means "from the browser". */
  readonly lang: Locale | undefined
  readonly className?: string
  readonly children: ReactNode
}

export function GuideLink({
  token,
  slug,
  lang,
  className,
  children,
}: GuideLinkProps) {
  return (
    <Link
      to="/s/$token/guides/$slug"
      params={{ token, slug }}
      search={lang === undefined ? {} : { lang }}
      reloadDocument
      preload={false}
      className={className}
    >
      {children}
    </Link>
  )
}
