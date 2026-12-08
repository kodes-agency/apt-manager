// The one page every unusable guest link gets, whatever the reason (decision 119): no word about whether the link
// was unknown, replaced, expired or blocked.
import { useEffect } from 'react'
import { pruneExpired } from '#/pwa/problem-outbox'
import { problemOutbox } from '#/pwa/problem-outbox-idb'
import { Heading, Lede, Stack, useT } from '#/ui'
import { shellMessages } from './shell-messages'

export function GuestUnavailable() {
  const t = useT(shellMessages)
  // A dead link sends nothing, so this is the moment to clear reports that waited too long (never live ones).
  useEffect(() => {
    void pruneExpired(problemOutbox()).catch(() => undefined)
  }, [])
  return (
    <Stack gap="md">
      <Heading level={1} kicker={t('unavailableKicker')}>
        {t('unavailableTitle')}
      </Heading>
      <Lede>{t('unavailableText')}</Lede>
    </Stack>
  )
}
