// One owner action at a time on a card: busy state, and a result line that screen readers hear (role="status"). A
// call that throws is told apart (final review ADM-9): an ended session (with "Sign in again"), no network, or the
// server failing, each in plain words.
import { useCallback, useState } from 'react'
import { Notice } from '#/ui'
import { SignInAgainLink } from '../-shared/AdminFailure'
import { FAILURE_WORDS, classifyFailure } from '../-shared/failure'

export interface ActionResult {
  readonly tone: 'success' | 'danger'
  readonly text: string
  /** The session ended: the line offers "Sign in again". */
  readonly signIn?: boolean
}

export function failureResult(error: unknown): ActionResult {
  const kind = classifyFailure(error)
  return kind === 'session'
    ? { tone: 'danger', text: FAILURE_WORDS.session, signIn: true }
    : { tone: 'danger', text: FAILURE_WORDS[kind] }
}

export function useAction() {
  const [isBusy, setIsBusy] = useState(false)
  const [result, setResult] = useState<ActionResult | null>(null)
  const run = useCallback(async (work: () => Promise<ActionResult>) => {
    setIsBusy(true)
    setResult(null)
    try {
      setResult(await work())
    } catch (error: unknown) {
      setResult(failureResult(error))
    } finally {
      setIsBusy(false)
    }
  }, [])
  return { isBusy, result, run, clear: () => setResult(null) }
}

/** The result of the last action. The live region stays in the page, so a new message is announced. */
export function ActionStatus({
  result,
}: {
  readonly result: ActionResult | null
}) {
  return (
    <div role="status">
      {result ? (
        <Notice
          tone={result.tone}
          announce="none"
          actions={result.signIn === true ? <SignInAgainLink /> : undefined}
        >
          {result.text}
        </Notice>
      ) : null}
    </div>
  )
}
