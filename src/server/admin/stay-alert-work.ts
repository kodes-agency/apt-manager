// The owner's alert buttons on the stay page: acknowledge (stops the repeats) and resolve (event kinds only; an alert
// a check owns clears by itself). Each answers an ActionResult; stay-actions.ts wraps each one in a POST admin server
// function.
import { acknowledgeAlertByOwner } from '#/flows/acknowledge-alert'
import { resolveAlertByOwner } from '#/flows/resolve-alert'
import type { AppServices } from '#/flows/services'
import { done, refused } from './action-result'
import type { ActionResult } from './action-result'

export async function acknowledgeStayAlertAction(
  services: AppServices,
  alertId: string,
): Promise<ActionResult> {
  const result = await acknowledgeAlertByOwner(alertId, {
    db: services.db,
    now: services.now,
  })
  return result.ok
    ? done('Acknowledged. The alert stops repeating.')
    : refused('That alert is no longer open. Reload the page.')
}

/** "Resolve" on an event alert of the stay (final admin review ADM-1). */
export async function resolveStayAlertAction(
  services: AppServices,
  alertId: string,
): Promise<ActionResult> {
  const result = await resolveAlertByOwner(services.db, {
    alertId,
    now: services.now(),
  })
  if (result.ok) return done('Resolved.')
  return refused(
    result.error === 'source_owned'
      ? 'This alert clears by itself once the cause is fixed; it cannot be resolved by hand.'
      : 'That alert is no longer open. Reload the page.',
  )
}
