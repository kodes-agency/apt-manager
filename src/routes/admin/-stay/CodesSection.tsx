// Door codes (product spec 3.4, decisions 98 and 118): every grant of the stay, newest first, with which one the guest
// sees now. Actions: "Revoke now" for a held code and "New door code" (both confirmed in a dialog first), "Retry"
// for a failed code, the ready chat message with the working codes (fetched on request: it holds the PIN), and
// "Code sent by hand" while the automatic chat send has given up. Without SwitchBot set up, "New door code", "Retry"
// and "Revoke now" are not offered (the server would refuse them) and a short note says why (final review ADM-13).
import { useState } from 'react'
import {
  markCodeSentByHandFn,
  newDoorCodeFn,
  retryCodeFn,
  revokeNowFn,
} from '#/server/admin/stay-actions'
import type { ActionResult } from '#/server/admin/stay-actions-work'
import { getStayCodeMessage } from '#/server/admin/stays'
import type { GrantView, StayDetail } from '#/server/admin/stays-work'
import { Button, Card, Cluster, Dialog, Text, formatSofiaDateTime } from '#/ui'
import { ActionAnswer } from './ActionAnswer'
import { ReadyMessage } from './ReadyMessage'
import { useStayAction } from './use-stay-action'

const GRANT_WORDS: Readonly<Record<GrantView['status'], string>> = {
  planned: 'Planned',
  creating: 'Sent to the keypad',
  confirmed: 'Confirmed on the keypad',
  expired: 'Expired',
  failed: 'Failed',
  revoking: 'Being removed',
  revoked: 'Removed',
  revoke_unverified: 'Removal not confirmed: delete it in the SwitchBot app',
  cancelled: 'Cancelled before it was sent',
}

const REVOKE_REASONS: Readonly<Record<string, string>> = {
  cancelled: 'the stay was cancelled',
  dates_changed: 'the dates changed',
  room_changed: 'the room changed',
  no_show: 'the guest did not arrive',
  new_code: 'you made a new code',
  owner: 'you revoked it',
}

const at = (iso: string): string => formatSofiaDateTime(new Date(iso), 'en')

type Message = { readonly en: string; readonly bg: string }

function GrantItem({
  grant,
  busy,
  onRevoke,
  onRetry,
}: {
  readonly grant: GrantView
  readonly busy: string | null
  readonly onRevoke: (grant: GrantView) => void
  readonly onRetry: (grant: GrantView) => void
}) {
  const notes = [
    grant.shownToGuest ? 'The guest sees this code now' : null,
    grant.revokeHeld ? 'Held: kept for a guest who has seen it' : null,
    grant.firstShownAt ? `First shown ${at(grant.firstShownAt)}` : null,
    grant.chatSentAt ? `Sent in the chat ${at(grant.chatSentAt)}` : null,
    grant.revokeReason
      ? `Retired because ${REVOKE_REASONS[grant.revokeReason] ?? grant.revokeReason}`
      : null,
  ].filter((note): note is string => note !== null)
  return (
    <li
      className="codes__item"
      data-status={grant.status}
      data-shown={grant.shownToGuest || undefined}
    >
      <p className="codes__door">
        {grant.accessPointName}
        {grant.apartmentCode ? (
          <span className="codes__apartment"> {grant.apartmentCode}</span>
        ) : null}
      </p>
      <p className="codes__status">{GRANT_WORDS[grant.status]}</p>
      <p className="codes__window">
        {at(grant.startsAt)} → {at(grant.endsAt)}
      </p>
      {notes.length > 0 ? (
        <ul className="codes__notes">
          {notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      ) : null}
      {grant.canRevokeNow || grant.canRetry ? (
        <Cluster gap="sm">
          {grant.canRevokeNow ? (
            <Button
              size="sm"
              variant="danger"
              isLoading={busy === `revoke-${grant.id}`}
              onClick={() => onRevoke(grant)}
            >
              Revoke now
            </Button>
          ) : null}
          {grant.canRetry ? (
            <Button
              size="sm"
              variant="secondary"
              isLoading={busy === `retry-${grant.id}`}
              onClick={() => onRetry(grant)}
            >
              Retry
            </Button>
          ) : null}
        </Cluster>
      ) : null}
    </li>
  )
}

export function CodesSection({
  detail,
  accessConfigured,
}: {
  readonly detail: StayDetail
  readonly accessConfigured: boolean
}) {
  const action = useStayAction()
  const [revoking, setRevoking] = useState<GrantView | null>(null)
  const [isNewOpen, setIsNewOpen] = useState(false)
  const [message, setMessage] = useState<Message | null>(null)
  const stayId = detail.stay.id

  const showMessage = () =>
    action.run('message', async (): Promise<ActionResult> => {
      const answer = await getStayCodeMessage({ data: { stayId } })
      if (answer.kind === 'no_code') {
        setMessage(null)
        return { ok: false, message: 'There is no confirmed code to send yet.' }
      }
      setMessage(answer.message)
      return {
        ok: true,
        message:
          'Send this in the platform chat. It holds the door code: do not paste it anywhere else.',
      }
    })

  const revoke = async () => {
    const grant = revoking
    setRevoking(null)
    if (grant === null) return
    await action.run(`revoke-${grant.id}`, () =>
      revokeNowFn({ data: { stayId, grantId: grant.id } }),
    )
  }

  const renew = async () => {
    setIsNewOpen(false)
    setMessage(null)
    await action.run('new', () => newDoorCodeFn({ data: { stayId } }))
  }

  return (
    <Card
      as="section"
      tone="sheet"
      title="Door codes"
      titleLevel={2}
      kicker="SwitchBot keypad"
    >
      {detail.grants.length === 0 ? (
        <Text tone="soft">
          No code yet. One is made 48 hours before arrival, or when check-in is
          done if that is earlier.
        </Text>
      ) : (
        <ol className="codes__list">
          {detail.grants.map((grant) => (
            <GrantItem
              key={grant.id}
              grant={grant}
              busy={action.busy}
              onRevoke={setRevoking}
              onRetry={(g) =>
                action.run(`retry-${g.id}`, () =>
                  retryCodeFn({ data: { stayId, grantId: g.id } }),
                )
              }
            />
          ))}
        </ol>
      )}
      {accessConfigured ? null : (
        <Text size="sm" tone="soft">
          SwitchBot is not connected on this server, so codes cannot be made,
          retried or removed from here. Manage the keypad in the SwitchBot app.
        </Text>
      )}
      <Cluster gap="sm">
        {detail.can.showCodeMessage ? (
          <Button
            variant="secondary"
            icon="key"
            isLoading={action.busy === 'message'}
            onClick={showMessage}
          >
            Show the code message
          </Button>
        ) : null}
        {detail.can.markCodeSentByHand ? (
          <Button
            variant="secondary"
            icon="check"
            isLoading={action.busy === 'by-hand'}
            onClick={() =>
              action.run('by-hand', () =>
                markCodeSentByHandFn({ data: { stayId } }),
              )
            }
          >
            Code sent by hand
          </Button>
        ) : null}
        {detail.can.newDoorCode ? (
          <Button
            variant="danger"
            isLoading={action.busy === 'new'}
            onClick={() => setIsNewOpen(true)}
          >
            New door code
          </Button>
        ) : null}
      </Cluster>
      <ActionAnswer answer={action.answer} />
      {message && action.answer?.action === 'message' ? (
        <ReadyMessage
          title="Door code message for the platform chat"
          messages={message}
        />
      ) : null}
      <Dialog
        isOpen={revoking !== null}
        onClose={() => setRevoking(null)}
        tone="danger"
        title="Revoke this code now?"
        description="The code is removed from the keypad on the next five-minute run and is not made again. A guest who still relies on it can no longer open the door. If no other held code is left, the held guest link stops working too."
        actions={
          <>
            <Button variant="quiet" onClick={() => setRevoking(null)}>
              Keep the code
            </Button>
            <Button variant="danger" onClick={revoke}>
              Revoke now
            </Button>
          </>
        }
      />
      <Dialog
        isOpen={isNewOpen}
        onClose={() => setIsNewOpen(false)}
        tone="danger"
        title="Make a new door code?"
        description="The current code is removed, even one the guest has seen, and a new code is made and sent in the platform chat once the keypad confirms it. Use it when the code or the guest link may have leaked."
        actions={
          <>
            <Button variant="quiet" onClick={() => setIsNewOpen(false)}>
              Keep the code
            </Button>
            <Button variant="danger" onClick={renew}>
              New door code
            </Button>
          </>
        }
      />
    </Card>
  )
}
