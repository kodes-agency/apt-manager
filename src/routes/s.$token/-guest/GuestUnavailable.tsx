// The one page every unusable guest link gets, whatever the reason (decision 119): no word about whether the link
// was unknown, replaced, expired or blocked.
import { Heading, Lede, Stack, useT } from '#/ui'
import { shellMessages } from './shell-messages'

export function GuestUnavailable() {
  const t = useT(shellMessages)
  return (
    <Stack gap="md">
      <Heading level={1} kicker={t('unavailableKicker')}>
        {t('unavailableTitle')}
      </Heading>
      <Lede>{t('unavailableText')}</Lede>
    </Stack>
  )
}
