// The guides the owner linked to the access points (the gate, the keypad), on the access page: one link per guide the
// guest may read now, under the ways in. Shows nothing when no point links one.
import type { GuestAccessItem } from '#/server/guest/access'
import { useT } from '#/ui'
import type { Locale } from '#/ui'
import { guideMessages } from './guide-messages'
import { GuideLinkList } from './GuideLinkList'

interface AccessGuidesProps {
  readonly token: string
  readonly lang: Locale | undefined
  readonly items: readonly GuestAccessItem[]
}

export function AccessGuides({ token, lang, items }: AccessGuidesProps) {
  const t = useT(guideMessages)
  const guides = items.flatMap((item) => (item.guide ? [item.guide] : []))
  const unique = guides.filter(
    (guide, index) => guides.findIndex((g) => g.slug === guide.slug) === index,
  )
  return (
    <GuideLinkList
      token={token}
      lang={lang}
      guides={unique}
      lead={t('accessGuide')}
    />
  )
}
