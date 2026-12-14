// A short list of guide links, each title in the guest's language (English when the Bulgarian one is empty): under the
// ways in on the access page, and the check-out guides on the home page's departure-day card. Shows nothing when empty.
import type { GuestGuideLink } from '#/server/guest/guides'
import { Icon, useLocale } from '#/ui'
import type { Locale } from '#/ui'
import { GuideLink } from './GuideLink'
import { localText } from './local-text'

interface GuideLinkListProps {
  readonly token: string
  readonly lang: Locale | undefined
  readonly guides: readonly GuestGuideLink[]
  /** Words before each title ("Read the guide:"), or none. */
  readonly lead?: string
}

export function GuideLinkList({
  token,
  lang,
  guides,
  lead,
}: GuideLinkListProps) {
  const locale = useLocale()
  if (guides.length === 0) return null
  return (
    <ul className="guide-access-links" role="list">
      {guides.map((guide) => {
        const title = localText(guide.title, locale)
        return (
          <li key={guide.slug}>
            <GuideLink
              token={token}
              slug={guide.slug}
              lang={lang}
              className="guide-access-links__link"
            >
              <Icon name="arrow" />
              <span>
                {lead === undefined ? null : `${lead} `}
                <span lang={title.lang === locale ? undefined : title.lang}>
                  {title.text}
                </span>
              </span>
            </GuideLink>
          </li>
        )
      })}
    </ul>
  )
}
