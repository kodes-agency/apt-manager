// "Share with your group": once the lead guest's card is saved, the others add themselves through the same link on
// their own phones (decision 81). The button opens the phone's share sheet, or copies the link where there is none
// (share-link.ts). The link shared is the check-in page without the language, so each guest's phone picks its own.
// The warning says plainly that the link opens the stay: it carries the door code once check-in is done.
import { useState } from 'react'
import { Button, Card, Cluster, Stack, Text, useT } from '#/ui'
import { checkInMessages } from './messages'
import { shareLink } from './share-link'
import type { ShareOutcome } from './share-link'

export function ShareWithGroup({ token }: { readonly token: string }) {
  const t = useT(checkInMessages)
  const [outcome, setOutcome] = useState<ShareOutcome | null>(null)
  async function share() {
    setOutcome(null)
    const url = new URL(`/s/${token}/check-in`, window.location.origin)
    setOutcome(await shareLink(navigator, url.href))
  }
  return (
    <Card tone="inset" title={t('shareTitle')} titleLevel={3}>
      <Stack gap="sm">
        <Text>{t('shareText')}</Text>
        <Text size="sm" tone="soft">
          {t('shareWarning')}
        </Text>
        <Cluster gap="sm">
          <Button variant="secondary" icon="link" onClick={() => void share()}>
            {t('shareButton')}
          </Button>
          <Text as="span" size="sm">
            <span role="status">
              {outcome === 'copied' ? t('shareCopied') : null}
              {outcome === 'failed' ? t('shareFailed') : null}
            </span>
          </Text>
        </Cluster>
      </Stack>
    </Card>
  )
}
