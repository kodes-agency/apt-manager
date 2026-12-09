// The result of the owner's last action on a card. The live region stays in the page, so a new line is announced.
import { useState } from 'react'
import { Button, Notice } from '#/ui'
import type { ActionLine } from './action-line'
import { SignInAgainLink } from './AdminFailure'

function LoadLatestButton({
  onLoad,
}: {
  readonly onLoad: () => Promise<void>
}) {
  const [isLoading, setIsLoading] = useState(false)
  const load = async () => {
    setIsLoading(true)
    try {
      await onLoad()
    } finally {
      setIsLoading(false)
    }
  }
  return (
    <Button size="sm" variant="secondary" isLoading={isLoading} onClick={load}>
      Load the latest
    </Button>
  )
}

export function ActionStatus({
  line,
  onLoadLatest,
}: {
  readonly line: ActionLine | null
  /** Where the card can start again from the page's newest data ("Load the latest"). */
  readonly onLoadLatest?: () => Promise<void>
}) {
  const actions =
    line?.signIn === true ? (
      <SignInAgainLink />
    ) : line?.loadLatest === true && onLoadLatest ? (
      <LoadLatestButton onLoad={onLoadLatest} />
    ) : undefined
  return (
    <div role="status">
      {line ? (
        <Notice tone={line.tone} announce="none" actions={actions}>
          {line.text}
        </Notice>
      ) : null}
    </div>
  )
}
