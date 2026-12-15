// The owner has already entered a departed stay directly in the portal. This records that
// fact locally. It never creates guests, outputs a file or changes the actual check-in.
import { stayAlertKey } from '#/modules/alerts'
import { resolveAlertsByDedupeKey } from '#/modules/alerts/index.server'
import { recordAudit } from '#/modules/audit/index.server'
import { listGuestReminderFacts } from '#/modules/check-in/index.server'
import { listStayRegistrations } from '#/modules/registration/index.server'
import {
  getStayRecordForUpdate,
  setEstiPortalConfirmation,
} from '#/modules/stays/index.server'
import type { AppDb } from '#/platform/db/client'
import { err, ok } from '#/shared/result'
import type { Result } from '#/shared/result'
import { lockStayCheckIn } from './check-in-support'
import { estiGuestReview } from './esti-guest-coverage'
import { busyOnRegistrationLock, lockRegistrations } from './plan-registrations'
import type { RegistrationPlanDeps } from './plan-registrations'

export interface PortalConfirmationInput {
  readonly stayId: string
  readonly revision: string
  readonly action: 'confirm' | 'undo'
}

type Deps = Pick<
  RegistrationPlanDeps,
  'db' | 'cipher' | 'now' | 'stayTimes'
> & {
  readonly estiReminderTime: string
  readonly lockWaitMs?: number
}

async function recordConfirmation(
  tx: AppDb,
  input: PortalConfirmationInput,
  deps: Deps,
): Promise<Result<void, { readonly kind: 'out_of_date' }>> {
  const { stayId, revision, action } = input
  await lockRegistrations(tx, deps.lockWaitMs)
  await lockStayCheckIn(tx, stayId)
  const stay = await getStayRecordForUpdate(tx, deps.cipher, stayId, {
    decryptName: false,
  })
  if (!stay) return err({ kind: 'out_of_date' })
  const now = deps.now()
  const review = estiGuestReview(
    stay,
    await listGuestReminderFacts(tx, stayId),
    await listStayRegistrations(tx, stayId),
    { now, stayTimes: deps.stayTimes, reminderTime: deps.estiReminderTime },
  )
  const confirm = action === 'confirm'
  if (
    !review ||
    review.revision !== revision ||
    (confirm ? !review.canConfirm : !review.confirmedAt)
  )
    return err({ kind: 'out_of_date' })

  await setEstiPortalConfirmation(tx, stayId, confirm ? now : null)
  if (confirm)
    await resolveAlertsByDedupeKey(
      tx,
      stayAlertKey('esti_reminder', stayId),
      now,
    )
  await recordAudit(tx, {
    actor: 'owner',
    action: confirm
      ? 'esti_stay_confirmed_in_portal'
      : 'esti_stay_confirmation_undone',
    subjectType: 'stay',
    subjectId: stayId,
    details: { guestCount: review.booked },
  })
  return ok(undefined)
}

export function changePortalConfirmation(
  input: PortalConfirmationInput,
  deps: Deps,
) {
  return busyOnRegistrationLock('esti_portal_confirmation', () =>
    deps.db.transaction((tx) => recordConfirmation(tx, input, deps)),
  )
}
