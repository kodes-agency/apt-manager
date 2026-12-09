// The check-in steps and which one the address may open. The step is in the address (?step=rules), so the phone's
// Back button and a reload stay in check-in. A step whose earlier part is not done yet opens that part instead: the
// lead guest's card before anything else, the house rules before the last two steps. The page writes the step it
// shows into the address (replacing the entry), so each entry is one screen and Back never shows the same one twice.
// Pure, so it is unit-tested.
import type { CheckInFormView } from '#/server/guest/check-in'

export const STEP_IDS = ['you', 'guests', 'rules', 'privacy', 'review'] as const
export type StepId = (typeof STEP_IDS)[number]
export const LAST_STEP = STEP_IDS.length - 1

/** How a re-read of the form went. Unavailable: the page has switched to the generic page already. */
export type Refreshed = 'ok' | 'unavailable' | 'failed'

export interface StepProgress {
  readonly isLeadConfirmed: boolean
  /** No house rules, or the current version accepted. */
  readonly areRulesDone: boolean
}

export function progressOf(
  form: Pick<CheckInFormView, 'checkIn' | 'houseRules'>,
): StepProgress {
  const lead = form.checkIn.guests.find(
    (guest) => guest.isLead && !guest.purged,
  )
  const rules = form.houseRules
  return {
    isLeadConfirmed: lead?.status === 'confirmed',
    areRulesDone:
      rules === null ||
      form.checkIn.houseRulesAcceptedVersion === rules.version,
  }
}

/** The index of the step to show for the step in the address (none: where a guest who comes back starts). */
export function stepFromSearch(
  requested: StepId | undefined,
  progress: StepProgress,
): number {
  if (!progress.isLeadConfirmed) return STEP_IDS.indexOf('you')
  if (requested === undefined) return STEP_IDS.indexOf('guests')
  const asked = STEP_IDS.indexOf(requested)
  return progress.areRulesDone
    ? asked
    : Math.min(asked, STEP_IDS.indexOf('rules'))
}

/**
 * How the page moves between steps. Forward: a new history entry. Back (the page's own button): the browser's Back
 * when the entry before is the step before, so the page's and the phone's Back buttons agree; else the entry is
 * replaced. Settle: the shown step written into the address in place of the entry.
 */
export type StepMove = 'forward' | 'back' | 'settle'

export type StepNavigation =
  | { readonly kind: 'push'; readonly to: StepId; readonly cameFrom: StepId }
  | { readonly kind: 'replace'; readonly to: StepId }
  | { readonly kind: 'history-back' }

/** `cameFrom`: the step the current history entry was reached from by moving forward, if it was. */
export function stepNavigation(
  move: StepMove,
  from: StepId,
  to: StepId,
  cameFrom: StepId | undefined,
): StepNavigation {
  if (move === 'forward') return { kind: 'push', to, cameFrom: from }
  if (move === 'back' && cameFrom === to) return { kind: 'history-back' }
  return { kind: 'replace', to }
}

// Kept in the history entry's state, which the browser keeps across a reload.
const CAME_FROM_KEY = 'checkInCameFrom'

/** The history state of an entry reached by moving forward from `from`. */
export function cameFromState(from: StepId): Readonly<Record<string, StepId>> {
  return { [CAME_FROM_KEY]: from }
}

/** The step an entry was reached from by moving forward; undefined for any other entry. */
export function cameFromOf(state: unknown): StepId | undefined {
  if (typeof state !== 'object' || state === null) return undefined
  const value: unknown = Reflect.get(state, CAME_FROM_KEY)
  return STEP_IDS.find((id) => id === value)
}
