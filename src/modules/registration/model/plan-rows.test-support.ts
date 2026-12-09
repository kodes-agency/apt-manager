// Shared set-up of the registration row planner tests (plan-rows*.test.ts): the planner call with its defaults and the
// helpers that build hashes, snapshots and stored rows. Test support only; nothing in the app imports this file.
import { buildDelContent, buildEstiRow } from './esti-content'
import { planRegistrationRows } from './plan-rows'
import type { PlanInput, PlannedRegistration } from './plan-rows'
import { hashContent } from './row-hash'
import { A10, A11, STAY, guest, hashKey, row } from './fixtures.test-support'
import type {
  ExistingRegistration,
  PlanApartment,
  PlanGuest,
  PlanStay,
  RowSnapshot,
} from './types'

export const KEY = hashKey()

export function counter(prefix: string): () => string {
  let n = 0
  return () => `${prefix}-${(n += 1)}`
}

export function plan(patch: Partial<PlanInput> = {}) {
  return planRegistrationRows({
    stay: STAY,
    guests: [guest('g1')],
    apartments: [A10, A11],
    existingRows: [],
    hashKey: KEY,
    newId: counter('id'),
    newRegisterUin: counter('uin'),
    ...patch,
  })
}

export function built(g: PlanGuest, stay: PlanStay, apartment: PlanApartment) {
  const result = buildEstiRow({ stay, guest: g, apartment })
  if (!result.ok) throw new Error('fixture is invalid')
  return result.value
}

/** The hash a guest's current data gets, so a stored row can claim "nothing changed". */
export function hashOf(
  g: PlanGuest,
  stay: PlanStay = STAY,
  apartment: PlanApartment = A10,
): string {
  return hashContent(built(g, stay, apartment).content, KEY)
}

/** The DEL content for an entry reported with this snapshot at A10. */
export function delContent(g: PlanGuest, snapshot: RowSnapshot) {
  const result = buildDelContent({
    guest: g,
    snapshot,
    placeUin: A10.placeUin ?? '',
    floor: A10.floor,
  })
  if (!result.ok) throw new Error('fixture is invalid')
  return result.value
}

/** The snapshot a row made from this data stores. */
export function snapshotOf(
  g: PlanGuest,
  stay: PlanStay = STAY,
  apartment: PlanApartment = A10,
): RowSnapshot {
  return built(g, stay, apartment).snapshot
}

/** What the export flow stores for planned rows, so a test can run the planner again on its own output. */
export function stored(
  planned: readonly PlannedRegistration[],
  status: ExistingRegistration['status'],
): readonly ExistingRegistration[] {
  return planned.map((p) =>
    row({
      id: p.id,
      guestId: p.guestId,
      apartmentId: p.apartmentId,
      placeUin: p.placeUin,
      registerUin: p.registerUin,
      action: p.action,
      status,
      rowHash: p.rowHash,
      snapshot: p.snapshot,
    }),
  )
}

export const g1 = guest('g1')
export const CURRENT = hashOf(g1)
export const SNAPSHOT = snapshotOf(g1)
