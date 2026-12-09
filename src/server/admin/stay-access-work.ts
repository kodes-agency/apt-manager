// The owner's actions on a stay's access: release it before check-in, order a new door code, remove a held code now,
// retry a failed one (these two not while door codes are paused), and note that the code was sent in the chat by hand.
// Each calls one flow and answers an ActionResult; stay-actions.ts wraps each one in a POST admin server function.
// Nothing here holds or logs a PIN.
import { readJobSettings, readPauses } from '#/flows/flow-settings'
import { markCodeSentByHand } from '#/flows/mark-code-sent-by-hand'
import { newDoorCode } from '#/flows/new-door-code'
import { releaseAccess } from '#/flows/release-access'
import { retryDoorCode } from '#/flows/retry-door-code'
import { revokeDoorCode } from '#/flows/revoke-door-code'
import { FREQUENT_RUN } from '#/flows/scheduled/cadence'
import { isPaused } from '#/flows/scheduled/pauses'
import type { AppServices } from '#/flows/services'
import {
  done,
  refused,
  wordsFor,
  doorCodesPausedNote,
  pausedBy,
} from './action-result'
import type { ActionResult } from './action-result'

export async function releaseAccessAction(
  services: AppServices,
  stayId: string,
  note: string | null,
): Promise<ActionResult> {
  const result = await releaseAccess(
    { stayId, note },
    { db: services.db, cipher: services.cipher, now: services.now },
  )
  if (!result.ok)
    return refused(
      wordsFor(result.error, {
        not_booked: 'Only a booked stay can be released.',
        already_completed:
          'The guest has already checked in; there is nothing to release.',
        already_released: 'Access is already released.',
        note_too_long: 'The note is too long (500 characters at most).',
      }),
    )
  const paused = doorCodesPausedNote(await readPauses(services))
  return done(
    paused === null
      ? `Access released. The door code is made on the next ${FREQUENT_RUN}; once it is confirmed, "Show the code message" gives you the text to send in the platform chat.`
      : `Access released. ${paused} The door code is made on the first ${FREQUENT_RUN} after that.`,
  )
}

const SWITCHBOT_OFF =
  'SwitchBot is not connected, so door codes cannot be changed.'

/**
 * A new or retried code waits for the pause to end, and meanwhile the guest page shows "preparing" instead of the
 * code that still works on the keypad. So while door codes are paused both are refused, as without SwitchBot.
 */
async function refusedWhileDoorCodesPaused(
  services: AppServices,
): Promise<ActionResult | null> {
  const pauses = await readPauses(services)
  return isPaused(pauses, 'door_codes')
    ? refused(
        `Door codes are paused (${pausedBy('door_codes', pauses.door_codes)}). Resume them first.`,
      )
    : null
}

export async function newDoorCodeAction(
  services: AppServices,
  stayId: string,
): Promise<ActionResult> {
  if (services.access === null) return refused(SWITCHBOT_OFF)
  const paused = await refusedWhileDoorCodesPaused(services)
  if (paused !== null) return paused
  const job = await readJobSettings(services.db)
  const result = await newDoorCode(
    { stayId },
    {
      db: services.db,
      cipher: services.cipher,
      now: services.now,
      settings: job.access,
      stayTimes: job.stayTimes,
      prefix: services.access.prefix,
    },
  )
  if (!result.ok)
    return refused(
      wordsFor(result.error, {
        no_live_grant:
          'This stay has no door code yet; the first one is made automatically.',
        times_not_set:
          'The check-in and check-out times are not set in Settings.',
        window_invalid: 'The stay’s check-out is not after its check-in.',
        pin_unavailable:
          'No free code could be found for the keypad. Try again.',
        refused:
          'The current code cannot be replaced right now. Reload the page.',
      }),
    )
  return done(
    `A new code is on its way: the ${FREQUENT_RUN} puts it on the keypad and removes the old one. Once it is confirmed it is sent in the platform chat.`,
  )
}

export async function revokeNowAction(
  services: AppServices,
  stayId: string,
  grantId: string,
): Promise<ActionResult> {
  const job = await readJobSettings(services.db)
  const result = await revokeDoorCode(
    { stayId, grantId },
    {
      db: services.db,
      cipher: services.cipher,
      now: services.now,
      settings: job.access,
    },
  )
  if (!result.ok)
    return refused(
      wordsFor(result.error, {
        not_found: 'That code is not part of this stay. Reload the page.',
        not_held: 'That code is not held any more. Reload the page.',
      }),
    )
  // While door codes are paused no keypad call is made, removals included: the code keeps opening the door.
  const pauses = await readPauses(services)
  const paused = isPaused(pauses, 'door_codes')
  const parts = [
    paused
      ? `Door codes are paused (${pausedBy('door_codes', pauses.door_codes)}): the code stays on the keypad and keeps opening the door until door codes are switched back on; the first ${FREQUENT_RUN} after that removes it.`
      : `The code is being removed from the keypad on the next ${FREQUENT_RUN}.`,
    result.value.replacementLive
      ? 'The guest still has a working code on that door.'
      : paused
        ? ''
        : 'The guest has no working code on that door now.',
    result.value.linkRevoked ? 'The held guest link is revoked too.' : '',
  ]
  return done(parts.filter((p) => p !== '').join(' '))
}

export async function retryCodeAction(
  services: AppServices,
  stayId: string,
  grantId: string,
): Promise<ActionResult> {
  const paused = await refusedWhileDoorCodesPaused(services)
  if (paused !== null) return paused
  const job = await readJobSettings(services.db)
  const result = await retryDoorCode(
    { stayId, grantId },
    {
      db: services.db,
      cipher: services.cipher,
      now: services.now,
      settings: job.access,
    },
  )
  if (!result.ok)
    return refused(
      wordsFor(result.error, {
        not_found: 'That code is not part of this stay. Reload the page.',
        not_failed: 'That code has not failed. Reload the page.',
        live_grant_exists:
          'That door already has a working code for this stay.',
      }),
    )
  return done(
    `The code is sent to the keypad again on the next ${FREQUENT_RUN}.`,
  )
}

// The code was sent in the chat by hand (decision 120).

export async function markCodeSentByHandAction(
  services: AppServices,
  stayId: string,
): Promise<ActionResult> {
  const result = await markCodeSentByHand(services.db, {
    stayId,
    now: services.now(),
  })
  return result.ok
    ? done(
        `Noted: the app stops trying to send the code in the chat, and the alert clears on the next ${FREQUENT_RUN}.`,
      )
    : refused(
        'The app is not stuck on sending this stay’s code any more. Reload the page.',
      )
}
