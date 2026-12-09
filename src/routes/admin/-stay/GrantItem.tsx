// One grant in the door codes list: its door, status, window, the notes on who has seen it, and the Revoke and Retry
// buttons while the server allows them.
import type { GrantView } from '#/server/admin/stays-work'
import { Button, Cluster, formatSofiaDateTime } from '#/ui'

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

export function GrantItem({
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
