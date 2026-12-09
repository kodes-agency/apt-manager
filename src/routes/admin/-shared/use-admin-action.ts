// One owner action at a time on a card or a section of the stay page: remembers which action is working, keeps the
// line to show beside it, and, where asked, reloads the page's data after a change that worked. A call that throws
// is told apart in plain words (action-line.ts). The words of an answer are made in action-line.ts; this is only the
// state around them.
import { useRouter } from '@tanstack/react-router'
import { useCallback, useState } from 'react'
import { failureLine, isSuccess, lineOfAnswer } from './action-line'
import type { ActionAnswer, ActionLine } from './action-line'

export interface UseAdminActionOptions {
  /** Reload the page's data after an action that worked. Off for cards that reload themselves where they need it. */
  readonly refresh?: boolean
}

export interface AdminAction {
  /** The action now running, or null. */
  readonly busy: string | null
  readonly isBusy: boolean
  /** The last action's line, or null. */
  readonly line: ActionLine | null
  /** The name of the action that left `line`, or null. */
  readonly lastAction: string | null
  /** Runs `call` as the action `name` (a card with one action may leave the name out); resolves to its line. */
  readonly run: (...args: RunArgs) => Promise<ActionLine>
  readonly clear: () => void
}

type Call = () => Promise<ActionAnswer>
type RunArgs = readonly [call: Call] | readonly [name: string, call: Call]

const ONLY_ACTION = 'action'

interface Last {
  readonly action: string
  readonly line: ActionLine
}

export function useAdminAction({
  refresh = false,
}: UseAdminActionOptions = {}): AdminAction {
  const router = useRouter()
  const [busy, setBusy] = useState<string | null>(null)
  const [last, setLast] = useState<Last | null>(null)

  const run = useCallback(
    async (...args: RunArgs): Promise<ActionLine> => {
      const [action, call] =
        args.length === 1 ? ([ONLY_ACTION, args[0]] as const) : args
      setBusy(action)
      setLast(null)
      let line: ActionLine
      try {
        line = lineOfAnswer(await call())
      } catch (error: unknown) {
        line = failureLine(error)
      }
      setLast({ action, line })
      setBusy(null)
      if (refresh && isSuccess(line)) await router.invalidate()
      return line
    },
    [refresh, router],
  )

  return {
    busy,
    isBusy: busy !== null,
    line: last?.line ?? null,
    lastAction: last?.action ?? null,
    run,
    clear: () => setLast(null),
  }
}
