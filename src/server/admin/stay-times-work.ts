// The owner's marks on a stay's dates and times: did not arrive, left early, and the agreed check-in and check-out
// times. Each calls one flow (stay-owner-actions) and answers an ActionResult; stay-actions.ts wraps each one in a POST
// admin server function.
import { readJobSettings, readPauses } from '#/flows/flow-settings'
import { FREQUENT_RUN } from '#/flows/scheduled/cadence'
import type { AppServices } from '#/flows/services'
import {
  clearStayLeftEarly,
  clearStayNoShow,
  clearStayTimeOverride,
  markStayLeftEarly,
  markStayNoShow,
  setStayTimeOverride,
} from '#/flows/stay-owner-actions'
import type { StayOwnerActionDeps } from '#/flows/stay-owner-actions'
import { getSetting } from '#/modules/settings/index.server'
import { isCalendarDay, isWallTime, sofiaWallTime } from '#/shared/sofia-time'
import { done, doorCodesPausedNote, refused, wordsFor } from './action-result'
import type { ActionResult } from './action-result'

async function ownerActionDeps(
  services: AppServices,
): Promise<StayOwnerActionDeps> {
  const [job, graceDays] = await Promise.all([
    readJobSettings(services.db),
    getSetting(services.db, 'links.grace_days'),
  ])
  return {
    db: services.db,
    cipher: services.cipher,
    now: services.now,
    settings: { graceDays, stayTimes: job.stayTimes },
    lockWaitMs: services.lockWaitMs,
  }
}

/** What follows a change to the stay's dates: while door codes are paused, only the ЕСТИ rows do. */
async function afterStayChange(services: AppServices): Promise<string> {
  const paused = doorCodesPausedNote(await readPauses(services))
  return paused === null
    ? ` Door codes and ЕСТИ rows follow on the next ${FREQUENT_RUN}.`
    : ` ЕСТИ rows follow on the next ${FREQUENT_RUN}. ${paused} The first ${FREQUENT_RUN} after that brings the door codes in line.`
}

export async function markNoShowAction(
  services: AppServices,
  stayId: string,
): Promise<ActionResult> {
  const result = await markStayNoShow(stayId, await ownerActionDeps(services))
  return result.ok
    ? done(`Marked as did not arrive.${await afterStayChange(services)}`)
    : refused(wordsFor(result.error))
}

export async function clearNoShowAction(
  services: AppServices,
  stayId: string,
): Promise<ActionResult> {
  const result = await clearStayNoShow(stayId, await ownerActionDeps(services))
  return result.ok
    ? done(`"Did not arrive" is undone.${await afterStayChange(services)}`)
    : refused(
        wordsFor(result.error, {
          not_owner_mark:
            'Beds24 marked this no-show, so it is cleared in Beds24, not here.',
        }),
      )
}

export async function markLeftEarlyAction(
  services: AppServices,
  stayId: string,
  day: string,
): Promise<ActionResult> {
  const result = await markStayLeftEarly(
    stayId,
    day,
    await ownerActionDeps(services),
  )
  return result.ok
    ? done(`Marked as left early.${await afterStayChange(services)}`)
    : refused(
        wordsFor(result.error, {
          invalid_day:
            'Pick a day from the arrival day to the departure day of this stay.',
        }),
      )
}

export async function clearLeftEarlyAction(
  services: AppServices,
  stayId: string,
): Promise<ActionResult> {
  const result = await clearStayLeftEarly(
    stayId,
    await ownerActionDeps(services),
  )
  return result.ok
    ? done(`"Left early" is undone.${await afterStayChange(services)}`)
    : refused(wordsFor(result.error))
}

export interface TimeOverrideInput {
  /** Sofia day and wall time of the agreed check-in; both empty keeps the settings time. */
  readonly checkInDay: string | null
  readonly checkInTime: string | null
  readonly checkOutDay: string | null
  readonly checkOutTime: string | null
}

type Instant = Date | null | 'invalid'

function instantOf(day: string | null, time: string | null): Instant {
  if (day === null && time === null) return null
  if (day === null || time === null) return 'invalid'
  if (!isCalendarDay(day) || !isWallTime(time)) return 'invalid'
  return sofiaWallTime(day, time)
}

const CODE_CHANGE_NOTE =
  'If the guest already has a code and it changes, send the new code in the booking chat once the keypad confirms it.'

export async function setTimeOverrideAction(
  services: AppServices,
  stayId: string,
  input: TimeOverrideInput,
): Promise<ActionResult> {
  const checkInAt = instantOf(input.checkInDay, input.checkInTime)
  const checkOutAt = instantOf(input.checkOutDay, input.checkOutTime)
  if (checkInAt === 'invalid' || checkOutAt === 'invalid')
    return refused('Give both a day and a time for each side you change.')
  if (checkInAt === null && checkOutAt === null)
    return refused('Change the check-in, the check-out, or both.')
  const result = await setStayTimeOverride(
    stayId,
    { checkInAt, checkOutAt },
    await ownerActionDeps(services),
  )
  if (!result.ok)
    return refused(
      wordsFor(result.error, {
        invalid_times:
          'Those times do not work: the check-out must come after the check-in.',
        not_booked_day:
          'Keep the booked days: check-in on the arrival day and check-out on the departure day. Only the time can move.',
      }),
    )
  const paused = doorCodesPausedNote(await readPauses(services))
  const next =
    paused === null
      ? `The next ${FREQUENT_RUN} updates the door code.`
      : `${paused} The first ${FREQUENT_RUN} after that updates the door code.`
  return done(`The new times are saved. ${next} ${CODE_CHANGE_NOTE}`)
}

export async function clearTimeOverrideAction(
  services: AppServices,
  stayId: string,
): Promise<ActionResult> {
  const result = await clearStayTimeOverride(
    stayId,
    await ownerActionDeps(services),
  )
  return result.ok
    ? done(
        `Back to the usual check-in and check-out times.${await afterStayChange(services)} ${CODE_CHANGE_NOTE}`,
      )
    : refused(wordsFor(result.error))
}
