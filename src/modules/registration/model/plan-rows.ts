// Decides which registration rows to add and which to void for one stay, from its guests, the apartments and the
// rows that already exist, and which pending rows are ready to export. Pure: ids and the hash key come in as
// parameters, nothing is read or written. The per-guest rules are in plan-guest.ts.
import { newId } from '#/shared/ids'
import { ROOM_MOVE_STRATEGY } from './open-questions'
import { planGuest } from './plan-guest'
import type { GuestPlan, PlaceDraft } from './plan-guest'
import type { PlanBlocker, PlanInput, RegistrationPlan } from './plan-types'
import type { ExistingRegistration } from './types'

export type {
  BlockerKind,
  ExportableRow,
  PlanBlocker,
  PlanInput,
  PlannedRegistration,
  RegistrationPlan,
} from './plan-types'

/**
 * The old DEL and the new NEW of a room move become one UPD at the new place (open question 5). A pending UPD that
 * already says exactly that is kept (and is exportable), so planning settles while the move waits for export.
 */
function mergeMoveIntoUpdate(
  plan: GuestPlan,
  rows: readonly ExistingRegistration[],
): GuestPlan {
  const del = plan.drafts.find((d) => d.action === 'DEL')
  const created = plan.drafts.find((d) => d.action === 'NEW')
  if (!del || !created || del.apartmentId === created.apartmentId) return plan
  const merged: PlaceDraft = {
    ...created,
    action: 'UPD',
    registerUin: del.registerUin,
  }
  const others = plan.drafts.filter((d) => d !== del && d !== created)
  const same = rows.find(
    (row) =>
      row.status === 'pending' &&
      row.action === 'UPD' &&
      row.apartmentId === merged.apartmentId &&
      row.registerUin === merged.registerUin &&
      row.rowHash === merged.rowHash,
  )
  return same
    ? {
        ...plan,
        drafts: others,
        toVoid: plan.toVoid.filter((v) => v.id !== same.id),
        exportable: [
          ...plan.exportable,
          { registrationId: same.id, content: merged.content },
        ],
      }
    : { ...plan, drafts: [...others, merged] }
}

/** Stay-level reasons nobody is exported: waiting for an apartment, or the booking is back to request/inquiry. */
function stayBlockers(input: PlanInput): readonly PlanBlocker[] {
  const { stay } = input
  const anyone = input.guests.some((g) => g.status === 'confirmed')
  if (!anyone || stay.status === 'cancelled' || stay.isNoShow) return []
  if (stay.status === 'pending')
    return [{ guestId: null, apartmentId: null, kind: 'stay_unconfirmed' }]
  return stay.apartmentId === null
    ? [{ guestId: null, apartmentId: null, kind: 'apartment_unassigned' }]
    : []
}

export function planRegistrationRows(input: PlanInput): RegistrationPlan {
  const makeId = input.newId ?? newId
  const strategy = input.roomMoveStrategy ?? ROOM_MOVE_STRATEGY
  const plans = input.guests
    // Never void or export stored rows when the identity is purged or unreadable.
    .filter((guest) => guest.identity !== null)
    .map((guest) => {
      const plan = planGuest(input, guest)
      return {
        guest,
        plan:
          strategy === 'upd_at_new_place'
            ? mergeMoveIntoUpdate(
                plan,
                input.existingRows.filter((row) => row.guestId === guest.id),
              )
            : plan,
      }
    })
  return {
    toAdd: plans.flatMap(({ guest, plan }) =>
      plan.drafts.map(({ content: _content, ...draft }) => ({
        id: makeId(),
        stayId: input.stay.id,
        guestId: guest.id,
        ...draft,
      })),
    ),
    toVoid: plans.flatMap(({ plan }) => plan.toVoid),
    blockers: [
      ...input.guests
        .filter((guest) => guest.identityUnreadable)
        .map((guest): PlanBlocker => ({
          guestId: guest.id,
          apartmentId: input.stay.apartmentId,
          kind: 'identity_unreadable',
        })),
      ...stayBlockers(input),
      ...plans.flatMap(({ plan }) => plan.blockers),
    ],
    exportable: plans.flatMap(({ plan }) => plan.exportable),
  }
}
