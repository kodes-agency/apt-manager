// What the phone does with an outbox entry after the server answered (src/pwa/problem-outbox.ts): a pure mapping,
// kept apart from the server function so it is unit-tested.
import type { SendVerdict } from '#/pwa/problem-outbox'
import type { SendReportAnswer } from '#/server/guest/problems'

export function verdictOf(answer: SendReportAnswer): SendVerdict {
  // A dead link will not come back: drop. A blocked address or a busy stay only says "not now": keep the entry.
  if (answer.kind === 'try_later') return 'later'
  if (answer.kind === 'unavailable') return 'refused'
  const { kind } = answer.outcome
  return kind === 'reported' || kind === 'already_sent' ? 'sent' : 'refused'
}
