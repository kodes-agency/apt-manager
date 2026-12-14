// What saving a guest card's draft came to, and what "Save guest" does when no draft exists on the server. Plain
// functions, so the cases are tested without a page (src/routes/s.$token/-check-in/use-guest-saver.ts uses them).
export type ConfirmResult = 'confirmed' | 'errors' | 'problem'

/** `skipped`: nothing to send (a blank card, or the same values as the last save). */
export type DraftSend = 'skipped' | 'saved' | 'errors' | 'problem'

/** The slice of the server's answer that decides the result; `threw` is a call that failed (no connection). */
export interface DraftAnswer {
  readonly kind: 'ok' | 'invalid' | 'unavailable' | 'busy' | 'refused' | 'threw'
}

export function sendResultOf(answer: DraftAnswer): DraftSend {
  if (answer.kind === 'ok') return 'saved'
  return answer.kind === 'invalid' ? 'errors' : 'problem'
}

/**
 * "Save guest" with no draft id. A blank card shows the server's usual "citizenship is required". A card with
 * something typed already has its real answer (field errors, or a failed save) from the save just made, which must
 * stay on the screen: replacing it with "citizenship required" hides the real problem and shows a false one.
 */
export function afterNoDraft(sent: DraftSend): {
  readonly result: ConfirmResult
  readonly showsRequired: boolean
} {
  if (sent === 'errors') return { result: 'errors', showsRequired: false }
  if (sent === 'problem') return { result: 'problem', showsRequired: false }
  return { result: 'errors', showsRequired: true }
}
