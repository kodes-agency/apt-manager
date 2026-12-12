// Which "ask the host" line the home page shows under the stay's dates (decision 167). Pure, so the rule is tested
// without a page.
import type { GuestHome } from '#/server/guest/home'

export type AskQuestion = 'askEarlyOrLate' | 'askLate' | 'askLateOrLeftBehind'

/**
 * From the arrival day until the departure day, a quiet line says where to ask for an early check-in or a late
 * check-out (decision 167): both on the arrival day, only the late check-out once the stay has begun. None before
 * arrival or after the stay, and none while the check-out card asks it already.
 */
export function askQuestionFor(
  home: Pick<GuestHome, 'stage' | 'nextStep'>,
): AskQuestion | null {
  if (home.nextStep === 'check_out') return null
  if (home.stage === 'arrival_day') return 'askEarlyOrLate'
  return home.stage === 'during_stay' ? 'askLate' : null
}
