// "Release access without check-in" (decision 10, product spec 3.2): the owner lets a booked guest in without online
// check-in. The check-in becomes `released` (only from not_started) and the release is audited, in one transaction.
// The door code then follows the normal rules (architecture 7.3: a released stay wants its code now); the caller runs
// the reconciler right after. The optional note stays in `check_in.released_note`; it is never logged or audited.
import { recordAudit } from '#/modules/audit/index.server'
import {
  getCheckIn,
  getOrCreateCheckIn,
  markCheckInReleased,
} from '#/modules/check-in/index.server'
import { getStayRecord } from '#/modules/stays/index.server'
import type { FieldCipher } from '#/platform/crypto/field-encryption'
import type { AppDb } from '#/platform/db/client'
import { logInfo } from '#/platform/log'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { apartmentCodeOf } from './access-support'

/** A short free-text reminder for the owner; longer input is refused. */
export const MAX_RELEASE_NOTE_LENGTH = 500

export interface ReleaseAccessDeps {
  readonly db: AppDb
  readonly cipher: FieldCipher
  readonly now: () => Date
}

export interface ReleaseAccessInput {
  readonly stayId: string
  readonly note?: string | null
}

export type ReleaseAccessError =
  | 'stay_not_found'
  | 'not_booked'
  | 'already_completed'
  | 'already_released'
  | 'note_too_long'

function noteOf(note: string | null | undefined): string | null {
  const trimmed = note?.trim() ?? ''
  return trimmed === '' ? null : trimmed
}

async function auditRelease(
  db: AppDb,
  stayId: string,
  apartmentCode: string | undefined,
): Promise<void> {
  await recordAudit(db, {
    actor: 'owner',
    action: 'access_released',
    subjectType: 'stay',
    subjectId: stayId,
    details: apartmentCode === undefined ? {} : { apartmentCode },
  })
}

export async function releaseAccess(
  input: ReleaseAccessInput,
  deps: ReleaseAccessDeps,
): Promise<Result<{ readonly stayId: string }, ReleaseAccessError>> {
  const note = noteOf(input.note)
  if (note !== null && note.length > MAX_RELEASE_NOTE_LENGTH)
    return err('note_too_long')
  const result = await deps.db.transaction(
    async (
      tx,
    ): Promise<Result<{ readonly stayId: string }, ReleaseAccessError>> => {
      const stay = await getStayRecord(tx, deps.cipher, input.stayId)
      if (stay === null) return err('stay_not_found')
      if (stay.status !== 'confirmed') return err('not_booked')
      const checkIn = await getOrCreateCheckIn(tx, stay.id)
      if (checkIn.status === 'completed') return err('already_completed')
      if (checkIn.status === 'released') return err('already_released')
      const released = await markCheckInReleased(tx, checkIn.id, {
        at: deps.now(),
        note,
      })
      if (!released) {
        const now = await getCheckIn(tx, stay.id)
        return err(
          now?.status === 'released' ? 'already_released' : 'already_completed',
        )
      }
      await auditRelease(
        tx,
        stay.id,
        await apartmentCodeOf(tx, stay.apartmentId),
      )
      return ok({ stayId: stay.id })
    },
  )
  if (result.ok) logInfo('access_released', { stayId: input.stayId })
  return result
}
