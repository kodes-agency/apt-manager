// Runs one owner action at a time for a section of the stay page: remembers which button is working, keeps the
// answer to show beside it, and reloads the page's data after a change that worked. A call that throws is told apart
// (final review ADM-9): an ended session (with "Sign in again"), no network, or the server failing; the owner always
// gets plain words, never a stack trace. A refusal is the server's own `{ ok: false, message }`.
import { useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import type { ActionResult } from '#/server/admin/stay-actions-work'
import { FAILURE_WORDS, classifyFailure } from '../-shared/failure'
import type { FailureKind } from '../-shared/failure'

export interface ActionAnswer {
  readonly action: string
  readonly result: ActionResult
  /** Set when the call threw instead of answering. */
  readonly failure?: FailureKind
}

export interface StayAction {
  /** The action now running, or null. */
  readonly busy: string | null
  /** The last action's answer, or null. */
  readonly answer: ActionAnswer | null
  readonly run: (
    action: string,
    call: () => Promise<ActionResult>,
  ) => Promise<ActionResult>
  readonly clear: () => void
}

export function useStayAction(): StayAction {
  const router = useRouter()
  const [busy, setBusy] = useState<string | null>(null)
  const [answer, setAnswer] = useState<ActionAnswer | null>(null)

  const run = async (
    action: string,
    call: () => Promise<ActionResult>,
  ): Promise<ActionResult> => {
    setBusy(action)
    setAnswer(null)
    let result: ActionResult
    let failure: FailureKind | undefined
    try {
      result = await call()
    } catch (error: unknown) {
      failure = classifyFailure(error)
      result = { ok: false, message: FAILURE_WORDS[failure] }
    }
    setAnswer(
      failure === undefined ? { action, result } : { action, result, failure },
    )
    setBusy(null)
    if (result.ok) await router.invalidate()
    return result
  }

  return { busy, answer, run, clear: () => setAnswer(null) }
}
