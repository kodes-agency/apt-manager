// The check-in page once check-in is complete: only names and a "complete" mark show (spec 3.1, 3.2); the other
// guests can still be added through the link. The way on is the access page: it shows the door code, or says why
// the code is not there yet (being prepared, or the apartment being confirmed), so the button names the page and
// does not promise a code.
import { Cluster, Heading, Notice, Stack, useT } from '#/ui'
import type { CheckInFormView } from '#/server/guest/check-in'
import type { Locale } from '#/ui'
import { GuestLink } from '../-guest/guest-link'
import { CheckInIntro } from './CheckInIntro'
import { GuestsSection } from './GuestsSection'
import type { Refreshed } from './check-in-steps'
import { checkInMessages } from './messages'

export interface CheckInDoneProps {
  readonly token: string
  readonly lang: Locale | undefined
  readonly form: CheckInFormView
  readonly refresh: () => Promise<Refreshed>
  readonly onUnavailable: () => void
}

export function CheckInDone({
  token,
  lang,
  form,
  refresh,
  onUnavailable,
}: CheckInDoneProps) {
  const t = useT(checkInMessages)
  return (
    <Stack gap="lg">
      <CheckInIntro stay={form.stay} />
      <Notice tone="success" title={t('doneTitle')}>
        {t('doneBody')}
      </Notice>
      <Stack gap="md" as="section" labelledBy="done-guests">
        <Heading level={2} id="done-guests" size="md">
          {t('doneGuests')}
        </Heading>
        <GuestsSection
          token={token}
          form={form}
          refresh={refresh}
          onUnavailable={onUnavailable}
        />
      </Stack>
      <Cluster>
        <GuestLink
          to="/s/$token/access"
          token={token}
          lang={lang}
          look={{ variant: 'primary' }}
        >
          {t('doneToAccess')}
        </GuestLink>
        <GuestLink
          to="/s/$token"
          token={token}
          lang={lang}
          look={{ variant: 'secondary' }}
        >
          {t('doneToStay')}
        </GuestLink>
      </Cluster>
    </Stack>
  )
}
