// The guides the owner linked to the access points (the gate, the keypad), on the access page: one link per guide the
// guest may read now, under the ways in. Shows nothing when no point links one.
import type { GuestAccessItem } from '#/flows/load-guest-access'
import { Icon, useLocale, useT } from '#/ui'
import type { Locale } from '#/ui'
import { guideMessages } from './guide-messages'
import { GuideLink } from './GuideLink'
import { localText } from './local-text'

interface AccessGuidesProps {
  readonly token: string
  readonly lang: Locale | undefined
  readonly items: readonly GuestAccessItem[]
}

export function AccessGuides({ token, lang, items }: AccessGuidesProps) {
  const t = useT(guideMessages)
  const locale = useLocale()
  const guides = items.flatMap((item) => (item.guide ? [item.guide] : []))
  const unique = guides.filter(
    (guide, index) => guides.findIndex((g) => g.slug === guide.slug) === index,
  )
  if (unique.length === 0) return null
  return (
    <ul className="guide-access-links" role="list">
      {unique.map((guide) => {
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
                {t('accessGuide')}{' '}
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
