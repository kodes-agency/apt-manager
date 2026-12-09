// The owner's sentence for a deliberate door-code pause (decisions 132 and 152), in the stay page's confirm dialogs.
// In shared/ because a page may not value-import server code; the server's own answers say the same thing through
// `doorCodesPausedWords` in server/admin/action-result.ts.

/**
 * While door codes are paused (the DOOR_CODES switch or the owner's setting) the 5-minute run makes no keypad call, so
 * an owner action that changes a stay's codes waits for the pause to end. The dialogs say this before the action.
 */
export const DOOR_CODES_PAUSED =
  'Door codes are paused, so nothing changes on the keypad until they are switched back on.'
