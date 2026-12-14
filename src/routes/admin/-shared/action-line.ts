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
  /** A save was refused because what it edits changed since the form was filled: the line offers "Load the latest". */
  readonly loadLatest?: boolean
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

/** Added to an action's own words when it worked but the page could not reload to show it. */
export const RELOAD_FAILED =
  'The page could not refresh: reload it to see the change.'

/**
 * Runs an owner action to its line. When `reload` is given and the action worked, the page's data reloads before
 * this settles, so the caller keeps its button busy until the page shows the change. A reload that fails is said
 * in the line (the action itself is done).
 */
export async function settleAction(
  call: () => Promise<ActionAnswer>,
  reload: (() => Promise<void>) | null,
): Promise<ActionLine> {
  let line: ActionLine
  try {
    line = lineOfAnswer(await call())
  } catch (error: unknown) {
    return failureLine(error)
  }
  if (reload === null || !isSuccess(line)) return line
  try {
    await reload()
  } catch {
    return { tone: 'danger', text: `${line.text} ${RELOAD_FAILED}` }
  }
  return line
}
