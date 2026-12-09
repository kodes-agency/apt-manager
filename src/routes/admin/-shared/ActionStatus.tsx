// The result of the owner's last action on a card. The live region stays in the page, so a new line is announced.
import { Notice } from '#/ui'
import type { ActionLine } from './action-line'
import { SignInAgainLink } from './AdminFailure'

export function ActionStatus({ line }: { readonly line: ActionLine | null }) {
  return (
    <div role="status">
      {line ? (
        <Notice
          tone={line.tone}
          announce="none"
          actions={line.signIn === true ? <SignInAgainLink /> : undefined}
        >
          {line.text}
        </Notice>
      ) : null}
    </div>
  )
}
