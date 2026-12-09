// The check-in steps and which one the address may open. The step is in the address (?step=rules), so the phone's
// Back button and a reload stay in check-in. A step whose earlier part is not done yet opens that part instead: the
// lead guest's card before anything else, the house rules before the last two steps. Pure, so it is unit-tested.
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
