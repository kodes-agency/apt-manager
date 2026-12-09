// The answer to the owner's last action in a section: a success or a refusal in plain words, announced politely. An
// ended session also offers "Sign in again".
import { Notice } from '#/ui'
import type { ActionLine } from '../-shared/action-line'
import { SignInAgainLink } from '../-shared/AdminFailure'

export function ActionAnswer({ line }: { readonly line: ActionLine | null }) {
  if (line === null) return null
  return (
    <Notice
      tone={line.tone}
      announce="polite"
      actions={line.signIn === true ? <SignInAgainLink /> : undefined}
    >
      {line.text}
      {line.fieldErrors && line.fieldErrors.length > 0 ? (
        <ul className="stay-errors">
          {line.fieldErrors.map((error) => (
            <li key={`${error.field}-${error.message}`}>{error.message}</li>
          ))}
        </ul>
      ) : null}
    </Notice>
  )
}
