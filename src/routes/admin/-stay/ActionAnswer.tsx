// The answer to the owner's last action in a section: a success or a refusal in plain words, announced politely. An
// ended session also offers "Sign in again".
import { Notice } from '#/ui'
import { SignInAgainLink } from '../-shared/AdminFailure'
import type { ActionAnswer as Answer } from './use-stay-action'

export function ActionAnswer({ answer }: { readonly answer: Answer | null }) {
  if (answer === null) return null
  const { result } = answer
  return (
    <Notice
      tone={result.ok ? 'success' : 'danger'}
      announce="polite"
      actions={answer.failure === 'session' ? <SignInAgainLink /> : undefined}
    >
      {result.message}
      {!result.ok && result.fieldErrors && result.fieldErrors.length > 0 ? (
        <ul className="stay-errors">
          {result.fieldErrors.map((error) => (
            <li key={`${error.field}-${error.message}`}>{error.message}</li>
          ))}
        </ul>
      ) : null}
    </Notice>
  )
}
