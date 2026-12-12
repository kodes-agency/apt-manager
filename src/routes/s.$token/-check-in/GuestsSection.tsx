// The guests of the stay: names and a "saved" mark only, never ID data (spec 3.1, 3.2). Another guest can be added
// now or later through the link, each with their own arrival day (decision 81). Saved guests are not edited here:
// corrections go through the host. Once the lead guest is saved, the link can be shared with the others.
import { useState } from 'react'
import { Button, Cluster, Notice, Stack, StatusPill, Text, useT } from '#/ui'
import type { CheckInFormView } from '#/server/guest/check-in'
import { DraftCard } from './DraftCard'
import { displayName } from './form-model'
import { checkInMessages } from './messages'
import { PrivacyNotice } from './PrivacyNotice'
import { ShareWithGroup } from './ShareWithGroup'
import type { Refreshed } from './check-in-steps'

interface GuestsSectionProps {
  readonly token: string
  readonly form: CheckInFormView
  readonly refresh: () => Promise<Refreshed>
  readonly onUnavailable: () => void
}

type Editing = { readonly guestId: string | null } | null

export function GuestsSection({
  token,
  form,
  refresh,
  onUnavailable,
}: GuestsSectionProps) {
  const t = useT(checkInMessages)
  const [editing, setEditing] = useState<Editing>(null)
  const [hasRefreshFailed, setHasRefreshFailed] = useState(false)
  const { guests, counts } = form.checkIn
  const shown = guests.filter((guest) => !guest.purged)
  const isLeadSaved = shown.some(
    (guest) => guest.isLead && guest.status === 'confirmed',
  )

  // Back to the list, read again; if the read fails the list says so (it may be behind).
  async function closeCard() {
    const refreshed = await refresh()
    setHasRefreshFailed(refreshed === 'failed')
    setEditing(null)
  }

  if (editing !== null) {
    const draft = shown.find((guest) => guest.id === editing.guestId)
    // Another guest may open the shared link on their own phone: the notice comes before their ID fields too.
    return (
      <Stack gap="lg">
        <PrivacyNotice />
        <DraftCard
          key={editing.guestId ?? 'new'}
          token={token}
          form={form}
          isLead={draft?.isLead ?? false}
          guestId={editing.guestId}
          onConfirmed={() => void closeCard()}
          onCancel={() => void closeCard()}
          onUnavailable={onUnavailable}
        />
      </Stack>
    )
  }

  return (
    <Stack gap="md">
      {hasRefreshFailed ? (
        <Notice tone="danger">{t('generalError')}</Notice>
      ) : null}
      <Text>
        {t('guestsEntered', {
          confirmed: counts.confirmed,
          booked: counts.booked,
        })}
      </Text>
      {counts.missing > 0 ? (
        <Notice tone="info">
          {t('guestsMissing', { count: counts.missing })}
        </Notice>
      ) : null}
      {counts.extra > 0 ? (
        <Notice tone="warning">{t('guestsExtra')}</Notice>
      ) : null}
      <ol className="check-in-guests">
        {shown.map((guest) => {
          const name = displayName(guest.names)
          return (
            <li key={guest.id} className="check-in-guests__item">
              <span className="check-in-guests__name">
                {name ?? t('guestNumber', { number: guest.position })}
                {guest.isLead ? (
                  <span className="check-in-guests__tag">
                    {' '}
                    · {t('guestLead')}
                  </span>
                ) : null}
              </span>
              {guest.status === 'confirmed' ? (
                <StatusPill kind="checkIn" tone="done">
                  {t('guestComplete')}
                </StatusPill>
              ) : (
                <Cluster gap="xs">
                  <StatusPill kind="checkIn" tone="progress">
                    {t('guestDraft')}
                  </StatusPill>
                  <Button
                    variant="quiet"
                    size="sm"
                    onClick={() => setEditing({ guestId: guest.id })}
                  >
                    {t('continueGuest')}
                  </Button>
                </Cluster>
              )}
            </li>
          )
        })}
      </ol>
      <Text size="sm" tone="soft">
        {t('guestsLater')}
      </Text>
      <Cluster>
        <Button
          variant="secondary"
          onClick={() => setEditing({ guestId: null })}
        >
          {t('addGuest')}
        </Button>
      </Cluster>
      {isLeadSaved ? <ShareWithGroup token={token} /> : null}
    </Stack>
  )
}
