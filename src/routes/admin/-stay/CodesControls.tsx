// The buttons under the door codes list and the two confirmation dialogs they and the list's Revoke open.
import { markCodeSentByHandFn } from '#/server/admin/stay-actions'
import type { StayDetail } from '#/server/admin/stays-work'
import { Button, Cluster, Dialog } from '#/ui'
import type { AdminAction } from '../-shared/use-admin-action'
import { newCodeWords, revokeCodeWords } from './door-code-words'

export function CodeButtons({
  detail,
  action,
  onShowMessage,
  onAskNew,
}: {
  readonly detail: StayDetail
  readonly action: AdminAction
  readonly onShowMessage: () => void
  readonly onAskNew: () => void
}) {
  return (
    <Cluster gap="sm">
      {detail.can.showCodeMessage ? (
        <Button
          variant="secondary"
          icon="key"
          isLoading={action.busy === 'message'}
          onClick={onShowMessage}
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
              markCodeSentByHandFn({ data: { stayId: detail.stay.id } }),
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
          onClick={onAskNew}
        >
          New door code
        </Button>
      ) : null}
    </Cluster>
  )
}

export function CodeDialogs({
  isRevokeOpen,
  isNewOpen,
  isPaused,
  onCloseRevoke,
  onCloseNew,
  onRevoke,
  onRenew,
}: {
  readonly isRevokeOpen: boolean
  readonly isNewOpen: boolean
  readonly isPaused: boolean
  readonly onCloseRevoke: () => void
  readonly onCloseNew: () => void
  readonly onRevoke: () => void
  readonly onRenew: () => void
}) {
  return (
    <>
      <Dialog
        isOpen={isRevokeOpen}
        onClose={onCloseRevoke}
        tone="danger"
        title="Revoke this code now?"
        description={revokeCodeWords(isPaused)}
        actions={
          <>
            <Button variant="quiet" onClick={onCloseRevoke}>
              Keep the code
            </Button>
            <Button variant="danger" onClick={onRevoke}>
              Revoke now
            </Button>
          </>
        }
      />
      <Dialog
        isOpen={isNewOpen}
        onClose={onCloseNew}
        tone="danger"
        title="Make a new door code?"
        description={newCodeWords(isPaused)}
        actions={
          <>
            <Button variant="quiet" onClick={onCloseNew}>
              Keep the code
            </Button>
            <Button variant="danger" onClick={onRenew}>
              New door code
            </Button>
          </>
        }
      />
    </>
  )
}
