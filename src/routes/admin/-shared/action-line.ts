// The line an owner action leaves on the page, and how a server answer or a thrown call becomes one. Pure (no React),
// so it is unit-tested. A refusal is the server's own `{ ok: false, message }`; a throw is one of three things, each
// in plain words (failure.ts), so the owner never sees a stack trace.
import type { ActionResult } from '#/server/admin/action-result'
import { FAILURE_WORDS, classifyFailure } from './failure'
import type { FailureContext } from './failure'

type Refusal = Extract<ActionResult, { readonly ok: false }>
type Success = Extract<ActionResult, { readonly ok: true }>

export interface ActionLine {
  readonly tone: 'success' | 'danger'
  readonly text: string
  /** The session ended: the line offers "Sign in again". */
  readonly signIn?: boolean
  /** Enter / edit guest: the fields the rules refused, each in plain words. */
  readonly fieldErrors?: Refusal['fieldErrors']
  /** Resend / Replace: the link with the ready chat messages. */
  readonly link?: Success['link']
}

/** What a call may answer: a server answer, or a line the page worded itself. */
export type ActionAnswer = ActionResult | ActionLine

/** The line for a call that threw. */
export function failureLine(
  error: unknown,
  context?: FailureContext,
): ActionLine {
  const kind = classifyFailure(error, context)
  return kind === 'session'
    ? { tone: 'danger', text: FAILURE_WORDS.session, signIn: true }
    : { tone: 'danger', text: FAILURE_WORDS[kind] }
}

/** The line for what a call answered. A page's own line passes through as it is. */
export function lineOfAnswer(answer: ActionAnswer): ActionLine {
  if (!('ok' in answer)) return answer
  if (answer.ok) {
    return answer.link === undefined
      ? { tone: 'success', text: answer.message }
      : { tone: 'success', text: answer.message, link: answer.link }
  }
  return answer.fieldErrors === undefined
    ? { tone: 'danger', text: answer.message }
    : { tone: 'danger', text: answer.message, fieldErrors: answer.fieldErrors }
}

/** Only an action that worked changes what the page shows, so only it reloads the page's data. */
export function isSuccess(line: ActionLine): boolean {
  return line.tone === 'success'
}
