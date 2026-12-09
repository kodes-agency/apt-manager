// What the owner's confirm dialogs promise about the keypad. The frequent run changes the keypad, and it makes no
// keypad call while door codes are paused on purpose (DOOR_CODES=off), so each dialog says when the change really
// happens. The words match the ones the server's answers use (action-result.ts, stay-access-work.ts).
import { DOOR_CODES_PAUSED } from '#/server/admin/action-result'
import { FREQUENT_RUN } from '#/shared/cadence'
import type { AdminLayoutView } from '#/server/admin/layout-work'

/** Whether the admin layout reports door codes paused. Without the layout nothing is known to be paused. */
export function isDoorCodesPaused(
  layout: Pick<AdminLayoutView, 'pausedSteps'> | null | undefined,
): boolean {
  return (
    layout?.pausedSteps.some((step) => step.pause === 'door_codes') ?? false
  )
}

/** "Revoke this code now?" */
export function revokeCodeWords(isPaused: boolean): string {
  const rest =
    'A guest who still relies on it can no longer open the door. If no other held code is left, the held guest link stops working too.'
  return isPaused
    ? `${DOOR_CODES_PAUSED} Until then the code still opens the door. The first ${FREQUENT_RUN} after that removes it, and it is not made again. ${rest}`
    : `The code is removed from the keypad on the next ${FREQUENT_RUN} and is not made again. ${rest}`
}

/** "Make a new door code?" */
export function newCodeWords(isPaused: boolean): string {
  const rest = 'Use it when the code or the guest link may have leaked.'
  return isPaused
    ? `${DOOR_CODES_PAUSED} Until then the current code keeps opening the door. The first ${FREQUENT_RUN} after that removes it, even one the guest has seen, and a new code is made and sent in the platform chat once the keypad confirms it. ${rest}`
    : `The current code is removed, even one the guest has seen, and a new code is made and sent in the platform chat once the keypad confirms it. ${rest}`
}

/** "Mark as did not arrive?" */
export function noShowWords(isPaused: boolean): string {
  const rest =
    'Check that this is the right stay. You can undo it, but the code comes back only on a later run.'
  return isPaused
    ? `${DOOR_CODES_PAUSED} The door code is removed from the keypad on the first ${FREQUENT_RUN} after that. Guests already reported to ЕСТИ get a removal on the next ${FREQUENT_RUN}, paused or not. ${rest}`
    : `The door code is removed from the keypad on the next ${FREQUENT_RUN}, and guests already reported to ЕСТИ get a removal. ${rest}`
}
