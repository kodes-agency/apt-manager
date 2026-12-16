// The home page's next step on the departure day, until the check-out time (decision 167): when to leave by (the
// stay's effective check-out time, so a late check-out the owner agreed shows here), the owner's check-out guides,
// and where to ask about a late check-out or something left behind. After the check-out time the home shows its
// post-stay state instead.
import type { GuestGuideLink } from '#/server/guest/guides'
import type { GuestHome } from '#/server/guest/home'
import { sofiaTimeOf } from '#/shared/sofia-time'
import { Card, Heading, Icon, Stack, Text, useT } from '#/ui'
import type { Locale } from '#/ui'
import { GuideLinkList } from '../../-guides/GuideLinkList'
import { AskTheHost } from './AskTheHost'
import { homeMessages } from './home-messages'

interface CheckOutCardProps {
  readonly home: GuestHome
  readonly guides: readonly GuestGuideLink[]
  readonly canWrite: boolean
  readonly token: string
  readonly lang: Locale | undefined
}

export function CheckOutCard({
  home,
  guides,
  canWrite,
  token,
  lang,
}: CheckOutCardProps) {
  const t = useT(homeMessages)
  const title =
    home.checkOutAt === null
      ? t('checkOutTitleToday')
      : t('checkOutTitle', { time: sofiaTimeOf(new Date(home.checkOutAt)) })
  return (
    <Card
      className="stay-next"
      kicker={t('nextStep')}
      title={title}
      actions={<Icon name="clock" />}
    >
      <Stack gap="md">
        <Text tone="soft">{t('checkOutText')}</Text>
        {guides.length === 0 ? null : (
          <Stack gap="xs">
            <Heading level={3} size="sm">
              {t('checkOutGuides')}
            </Heading>
            <GuideLinkList token={token} lang={lang} guides={guides} />
          </Stack>
        )}
        <AskTheHost
          question="askLateOrLeftBehind"
          hasBookingChat={home.hasBookingChat}
          canWrite={canWrite}
          token={token}
          lang={lang}
        />
      </Stack>
    </Card>
  )
}
