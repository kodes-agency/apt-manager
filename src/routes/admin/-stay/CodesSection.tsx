// Door codes (product spec 3.4, decisions 98 and 118): every grant of the stay, newest first, with which one the guest
// sees now. Actions: "Revoke now" for a held code and "New door code" (both confirmed in a dialog first), "Retry"
// for a failed code, the ready chat message with the working codes (fetched on request: it holds the PIN), and
// "Code sent by hand" while the automatic chat send has given up. Without SwitchBot set up, "New door code", "Retry"
// and "Revoke now" are not offered (the server would refuse them) and a short note says why.
import { retryCodeFn } from '#/server/admin/stay-actions'
import type { StayDetail } from '#/server/admin/stays-work'
import { Card, Text } from '#/ui'
import { ActionAnswer } from './ActionAnswer'
import { CodeButtons, CodeDialogs } from './CodesControls'
import { GrantItem } from './GrantItem'
import { ReadyMessage } from './ReadyMessage'
import { useDoorCodeActions } from './use-door-code-actions'
import { useDoorCodesPaused } from './use-door-codes-paused'

export function CodesSection({
  detail,
  accessConfigured,
}: {
  readonly detail: StayDetail
  readonly accessConfigured: boolean
}) {
  const stayId = detail.stay.id
  const isPaused = useDoorCodesPaused()
  const codes = useDoorCodeActions(stayId)
  const { action } = codes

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
              onRevoke={codes.setRevoking}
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
      <CodeButtons
        detail={detail}
        action={action}
        onShowMessage={codes.showMessage}
        onAskNew={() => codes.setIsNewOpen(true)}
      />
      <ActionAnswer line={action.line} />
      {codes.message && action.lastAction === 'message' ? (
        <ReadyMessage
          title="Door code message for the platform chat"
          messages={codes.message}
        />
      ) : null}
      <CodeDialogs
        isRevokeOpen={codes.revoking !== null}
        isNewOpen={codes.isNewOpen}
        isPaused={isPaused}
        onCloseRevoke={() => codes.setRevoking(null)}
        onCloseNew={() => codes.setIsNewOpen(false)}
        onRevoke={codes.revoke}
        onRenew={codes.renew}
      />
    </Card>
  )
}
