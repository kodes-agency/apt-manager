// The guest link (architecture 7.1): its state, "Resend link" (the same link, read back from Beds24, with the ready
// message) and "Replace link" (a new link, the old one stops working at once; confirmed in a dialog first).
import { useState } from 'react'
import { replaceLinkFn, resendLinkFn } from '#/server/admin/stay-actions'
import type { StayDetail } from '#/server/admin/stays-work'
import {
  Button,
  Card,
  Cluster,
  Dialog,
  FactList,
  Text,
  formatSofiaDateTime,
} from '#/ui'
import { ActionAnswer } from './ActionAnswer'
import { ReadyMessage } from './ReadyMessage'
import { LINK_WORDS } from './status-words'
import { useStayAction } from './use-stay-action'

const WRITE_ERRORS: Readonly<Record<string, string>> = {
  network: 'Beds24 could not be reached',
  unauthorized: 'Beds24 refused the app’s key',
  rejected: 'Beds24 refused the write',
  rate_limited: 'Beds24 asked the app to slow down',
  unknown: 'an unknown error',
}

const when = (iso: string | null): string =>
  iso === null ? 'Not yet' : formatSofiaDateTime(new Date(iso), 'en')

export function LinkSection({ detail }: { readonly detail: StayDetail }) {
  const action = useStayAction()
  const [isReplaceOpen, setIsReplaceOpen] = useState(false)
  const { link, stay } = detail
  const stayId = stay.id
  const result = action.answer?.result
  const shown = result?.ok && result.link ? result.link : null

  const replace = async () => {
    setIsReplaceOpen(false)
    await action.run('replace', () => replaceLinkFn({ data: { stayId } }))
  }

  return (
    <Card
      as="section"
      tone="sheet"
      title="Guest link"
      titleLevel={2}
      kicker="Check-in, code and guide"
    >
      {link === null ? (
        <Text tone="soft">
          No link yet. It is made when the booking is confirmed in Beds24.
        </Text>
      ) : (
        <FactList
          facts={[
            { term: 'State', value: LINK_WORDS[detail.statuses.link.value] },
            {
              term: 'In Beds24',
              value:
                link.writtenAt !== null
                  ? `Written ${when(link.writtenAt)}`
                  : link.lastWriteError
                    ? `Not yet: ${WRITE_ERRORS[link.lastWriteError] ?? link.lastWriteError} (${link.writeAttempts} tries)`
                    : 'Not yet',
            },
            { term: 'First opened', value: when(link.firstOpenedAt) },
            { term: 'Last opened', value: when(link.lastOpenedAt) },
            { term: 'Works until', value: when(link.expiresAt) },
          ]}
        />
      )}
      <Cluster gap="sm">
        <Button
          variant="secondary"
          icon="link"
          isLoading={action.busy === 'resend'}
          onClick={() =>
            action.run('resend', () => resendLinkFn({ data: { stayId } }))
          }
        >
          Resend link
        </Button>
        <Button
          variant="danger"
          isLoading={action.busy === 'replace'}
          onClick={() => setIsReplaceOpen(true)}
        >
          Replace link
        </Button>
      </Cluster>
      <ActionAnswer answer={action.answer} />
      {shown ? (
        <ReadyMessage
          title="Message for the platform chat"
          messages={shown.messages}
          url={shown.url}
        />
      ) : null}
      <Dialog
        isOpen={isReplaceOpen}
        onClose={() => setIsReplaceOpen(false)}
        tone="danger"
        title="Replace the guest link?"
        description="The current link stops working at once, also on the guest’s phone. The new link goes into Beds24 and you send it in the platform chat. The door code does not change: if the link leaked, also make a new door code."
        actions={
          <>
            <Button variant="quiet" onClick={() => setIsReplaceOpen(false)}>
              Keep the link
            </Button>
            <Button variant="danger" onClick={replace}>
              Replace link
            </Button>
          </>
        }
      />
    </Card>
  )
}
