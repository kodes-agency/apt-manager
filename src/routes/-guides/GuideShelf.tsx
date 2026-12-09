// The guides on the guest home page: a contents page of the welcome book, grouped by category in reading order, each
// title in the guest's language (English when the Bulgarian one is empty). Shows nothing when no guide is open yet.
import { GUIDE_CATEGORIES } from '#/modules/guides'
import type { GuestGuideLink } from '#/server/guest/guides'
import { Card, Icon, Stack, useLocale, useT } from '#/ui'
import type { Locale } from '#/ui'
import { CATEGORY_LABELS } from './categories'
import { guideMessages } from './guide-messages'
import { GuideLink } from './GuideLink'
import { localText } from './local-text'

interface GuideShelfProps {
  readonly token: string
  readonly lang: Locale | undefined
  readonly guides: readonly GuestGuideLink[]
  /** Before check-in, a line says more guides may follow. */
  readonly checkInDone: boolean
}

export function GuideShelf({
  token,
  lang,
  guides,
  checkInDone,
}: GuideShelfProps) {
  const t = useT(guideMessages)
  const locale = useLocale()
  if (guides.length === 0) return null
  const groups = GUIDE_CATEGORIES.map((category) => ({
    category,
    guides: guides.filter((guide) => guide.category === category),
  })).filter((group) => group.guides.length > 0)
  return (
    <Card
      padding="lg"
      kicker={t('shelfKicker')}
      title={t('shelfTitle')}
      className="guide-shelf"
    >
      <Stack gap="lg">
        {groups.map((group) => (
          <section
            key={group.category}
            className="guide-shelf__group"
            aria-labelledby={`guide-group-${group.category}`}
          >
            <h3
              className="guide-shelf__category"
              id={`guide-group-${group.category}`}
            >
              {t(CATEGORY_LABELS[group.category])}
            </h3>
            <ul className="guide-contents" role="list">
              {group.guides.map((guide) => {
                const title = localText(guide.title, locale)
                return (
                  <li key={guide.slug}>
                    <GuideLink
                      token={token}
                      slug={guide.slug}
                      lang={lang}
                      className="guide-contents__link"
                    >
                      <span className="guide-contents__title" lang={title.lang}>
                        {title.text}
                      </span>
                      <span className="guide-contents__leader" aria-hidden />
                      <span className="guide-contents__read" aria-hidden>
                        {t('openGuide')}
                        <Icon name="arrow" />
                      </span>
                    </GuideLink>
                  </li>
                )
              })}
            </ul>
          </section>
        ))}
        {checkInDone ? null : (
          <p className="guide-shelf__note">{t('shelfAfterCheckIn')}</p>
        )}
      </Stack>
    </Card>
  )
}
