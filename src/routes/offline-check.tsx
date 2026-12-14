// Phase 0 (P0.4 check 10) only: open once, then reload in airplane mode. Removed when the guest pages exist.
import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { saveForOffline } from '#/pwa/save-for-offline'
import type { OfflineSaveResult } from '#/pwa/save-for-offline'
import { Card, Heading, PageShell, Text } from '#/ui'
import { PROPERTY_BRAND } from '#/shared/brand'
import { SOFIA_TIME_ZONE } from '#/shared/sofia-time'

const SOFIA_TIME = new Intl.DateTimeFormat('en-GB', {
  timeZone: SOFIA_TIME_ZONE,
  dateStyle: 'medium',
  timeStyle: 'medium',
})

export const Route = createFileRoute('/offline-check')({
  head: () => ({
    meta: [{ title: 'Offline check' }, { name: 'robots', content: 'noindex' }],
  }),
  loader: () => {
    // Keep the label with the saved instant. WebKit and Node use different date separators.
    const now = new Date()
    return { renderedAt: now.toISOString(), label: SOFIA_TIME.format(now) }
  },
  component: OfflineCheck,
})

const STATUS: Record<OfflineSaveResult | 'saving', string> = {
  saving: 'Saving on this phone…',
  saved: 'Saved on this phone. Turn on airplane mode and reload.',
  'stay-saved': 'Saved on this phone. Turn on airplane mode and reload.',
  'offline-copy': 'Could not reach the server: this is the saved copy.',
  failed: 'Could not save this page on this phone.',
  unsupported: 'This browser cannot save pages.',
}

function OfflineCheck() {
  const { renderedAt, label } = Route.useLoaderData()
  const [status, setStatus] = useState<OfflineSaveResult | 'saving'>('saving')

  useEffect(() => {
    void saveForOffline().then(setStatus)
  }, [])

  return (
    <PageShell variant="guest" brand={PROPERTY_BRAND} brandNote="Phase 0 check">
      <Heading level={1} kicker="Test page">
        Offline check
      </Heading>
      <Card>
        <Text>
          Page made by the server at{' '}
          <time data-testid="rendered-at" dateTime={renderedAt}>
            {label}
          </time>{' '}
          (Sofia time).
        </Text>
        <p className="ui-text" role="status">
          {STATUS[status]}
        </p>
      </Card>
    </PageShell>
  )
}
