import { describe, expect, test } from 'vitest'
import { buildDelContent, buildEstiRow } from './esti-content'
import { planRegistrationRows } from './plan-rows'
import type { PlanInput, PlannedRegistration } from './plan-rows'
import { hashContent, isRowHashCurrent } from './row-hash'
import {
  A10,
  A11,
  BG_IDENTITY,
  DE_IDENTITY,
  STAY,
  guest,
  hashKey,
  row,
} from './fixtures.test-support'
import type {
  ExistingRegistration,
  PlanApartment,
  PlanGuest,
  PlanStay,
  RowSnapshot,
} from './types'

const KEY = hashKey()

function counter(prefix: string): () => string {
  let n = 0
  return () => `${prefix}-${(n += 1)}`
}

function plan(patch: Partial<PlanInput> = {}) {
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

function built(g: PlanGuest, stay: PlanStay, apartment: PlanApartment) {
  const result = buildEstiRow({ stay, guest: g, apartment })
  if (!result.ok) throw new Error('fixture is invalid')
  return result.value
}

/** The hash a guest's current data gets, so a stored row can claim "nothing changed". */
function hashOf(
  g: PlanGuest,
  stay: PlanStay = STAY,
  apartment: PlanApartment = A10,
): string {
  return hashContent(built(g, stay, apartment).content, KEY)
}

/** The DEL content for an entry reported with this snapshot at A10. */
function delContent(g: PlanGuest, snapshot: RowSnapshot) {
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
function snapshotOf(
  g: PlanGuest,
  stay: PlanStay = STAY,
  apartment: PlanApartment = A10,
): RowSnapshot {
  return built(g, stay, apartment).snapshot
}

/** What the export flow stores for planned rows, so a test can run the planner again on its own output. */
function stored(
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

const g1 = guest('g1')
const CURRENT = hashOf(g1)
const SNAPSHOT = snapshotOf(g1)

describe('new rows', () => {
  test('adds one pending NEW per confirmed guest', () => {
    const result = plan({ guests: [g1, guest('g2', DE_IDENTITY)] })
    expect(result.toVoid).toEqual([])
    expect(result.toAdd).toHaveLength(2)
    expect(result.toAdd[0]).toEqual({
      id: 'id-1',
      stayId: 'stay-1',
      guestId: 'g1',
      apartmentId: 'apt-a10',
      placeUin: A10.placeUin,
      registerUin: 'uin-1',
      action: 'NEW',
      rowHash: CURRENT,
      snapshot: SNAPSHOT,
    })
    expect(result.toAdd[1]?.registerUin).toBe('uin-2')
  })

  test('skips draft guests', () => {
    expect(
      plan({ guests: [guest('g1', BG_IDENTITY, { status: 'draft' })] }).toAdd,
    ).toEqual([])
  })

  test('a stay with no guests makes no rows', () => {
    expect(plan({ guests: [] })).toEqual({
      toAdd: [],
      toVoid: [],
      blockers: [],
      exportable: [],
    })
  })

  test('is idempotent: a pending NEW that still matches is kept', () => {
    const pending = row({ status: 'pending', rowHash: CURRENT })
    expect(plan({ existingRows: [pending] })).toEqual({
      toAdd: [],
      toVoid: [],
      blockers: [],
      exportable: [
        { registrationId: pending.id, content: built(g1, STAY, A10).content },
      ],
    })
  })

  test('a guest added later gets their own NEW with their own dates and nothing else changes', () => {
    const later = guest('g2', DE_IDENTITY, {
      arrivalOn: '2027-01-11',
      departureOn: '2027-01-12',
    })
    const exported = row({ status: 'exported', rowHash: CURRENT })
    const result = plan({ guests: [g1, later], existingRows: [exported] })
    expect(result.toAdd.map((r) => [r.guestId, r.action])).toEqual([
      ['g2', 'NEW'],
    ])
    expect(result.toAdd[0]?.rowHash).toBe(hashOf(later))
    expect(result.toAdd[0]?.rowHash).not.toBe(hashOf(guest('g2', DE_IDENTITY)))
    expect(result.toVoid).toEqual([])
  })
})

describe('waiting for an apartment', () => {
  const unassigned = { ...STAY, apartmentId: null }

  test('makes no rows and says the stay is blocked', () => {
    expect(plan({ stay: unassigned })).toEqual({
      toAdd: [],
      toVoid: [],
      blockers: [
        { guestId: null, apartmentId: null, kind: 'apartment_unassigned' },
      ],
      exportable: [],
    })
  })

  test('says nothing when there are no confirmed guests to register', () => {
    expect(plan({ stay: unassigned, guests: [] }).blockers).toEqual([])
  })

  test('an exported stay moved back to the virtual room keeps its entry: no DEL while still active (M2)', () => {
    const exported = row({ status: 'exported', rowHash: CURRENT })
    expect(plan({ stay: unassigned, existingRows: [exported] })).toEqual({
      toAdd: [],
      toVoid: [],
      blockers: [
        { guestId: null, apartmentId: null, kind: 'apartment_unassigned' },
      ],
      exportable: [],
    })
  })

  test('a pending row of a stay back in the virtual room is voided, not exported to a place it left', () => {
    const exported = row({ status: 'exported', rowHash: CURRENT })
    const pendingUpd = row({ action: 'UPD', status: 'pending', rowHash: 'x' })
    const result = plan({
      stay: unassigned,
      existingRows: [exported, pendingUpd],
    })
    expect(result.toVoid).toEqual([
      { id: pendingUpd.id, reason: 'no_longer_needed' },
    ])
    expect(result.toAdd).toEqual([])
  })

  test('a held stay placed again in the same apartment adds nothing', () => {
    const exported = row({ status: 'exported', rowHash: CURRENT })
    expect(plan({ existingRows: [exported] }).toAdd).toEqual([])
  })

  test('a held stay that is then cancelled gets its DEL', () => {
    const exported = row({ status: 'exported', rowHash: CURRENT })
    const result = plan({
      stay: { ...unassigned, status: 'cancelled' },
      existingRows: [exported],
    })
    expect(result.toAdd.map((r) => [r.action, r.apartmentId])).toEqual([
      ['DEL', A10.id],
    ])
  })
})

describe('times not set (D7)', () => {
  test('blocks the row with times_not_set', () => {
    expect(plan({ stay: { ...STAY, checkInTime: null } }).blockers).toEqual([
      { guestId: 'g1', apartmentId: A10.id, kind: 'times_not_set' },
    ])
  })
})

describe('changes before export', () => {
  test('a changed value voids the pending row and adds a fresh NEW with the same register uin', () => {
    const pending = row({
      status: 'pending',
      rowHash: 'stale',
      registerUin: 'uin-keep',
    })
    const result = plan({ existingRows: [pending] })
    expect(result.toVoid).toEqual([
      { id: pending.id, reason: 'values_changed' },
    ])
    expect(result.toAdd).toHaveLength(1)
    expect(result.toAdd[0]).toMatchObject({
      action: 'NEW',
      registerUin: 'uin-keep',
      rowHash: CURRENT,
    })
  })

  test('a purged hash counts as changed', () => {
    const pending = row({ status: 'pending', rowHash: null })
    expect(plan({ existingRows: [pending] }).toAdd).toHaveLength(1)
  })

  test('cancelling voids the pending row and adds nothing', () => {
    const pending = row({ status: 'pending', rowHash: CURRENT })
    const result = plan({
      stay: { ...STAY, status: 'cancelled' },
      existingRows: [pending],
    })
    expect(result.toVoid).toEqual([
      { id: pending.id, reason: 'no_longer_needed' },
    ])
    expect(result.toAdd).toEqual([])
  })

  test('a no-show voids the pending row', () => {
    const pending = row({ status: 'pending', rowHash: CURRENT })
    const result = plan({
      stay: { ...STAY, isNoShow: true },
      existingRows: [pending],
    })
    expect(result.toVoid).toHaveLength(1)
    expect(result.toAdd).toEqual([])
  })

  test('a room move voids the pending row at the old place and adds NEW at the new one', () => {
    const pending = row({ status: 'pending', rowHash: CURRENT })
    const result = plan({
      stay: { ...STAY, apartmentId: A11.id },
      existingRows: [pending],
    })
    expect(result.toVoid).toEqual([
      { id: pending.id, reason: 'no_longer_needed' },
    ])
    expect(result.toAdd).toHaveLength(1)
    expect(result.toAdd[0]).toMatchObject({
      action: 'NEW',
      apartmentId: A11.id,
      placeUin: A11.placeUin,
    })
    expect(result.toAdd[0]?.registerUin).not.toBe(pending.registerUin)
  })

  test('ignores void rows', () => {
    const voided = row({ status: 'void', rowHash: CURRENT })
    expect(plan({ existingRows: [voided] }).toAdd).toHaveLength(1)
  })
})

describe('after export', () => {
  const exported = row({
    status: 'exported',
    rowHash: CURRENT,
    registerUin: 'uin-1',
    snapshot: SNAPSHOT,
  })

  test.each([
    ['default price', { apartments: [{ ...A10, defaultNightPrice: '130' }] }],
    [
      'default times',
      { stay: { ...STAY, checkInTime: '14:00', checkOutTime: '10:00' } },
    ],
    ['room code', { apartments: [{ ...A10, code: 'A-10' }] }],
  ])(
    'a changed settings %s creates no UPD for an exported stay (D8)',
    (_name, patch: Partial<PlanInput>) => {
      expect(plan({ existingRows: [exported], ...patch }).toAdd).toEqual([])
    },
  )

  test("the stay's own price override still creates a UPD (D8)", () => {
    const stay = { ...STAY, priceOverride: '95' }
    const result = plan({ stay, existingRows: [exported] })
    expect(result.toAdd[0]).toMatchObject({
      action: 'UPD',
      rowHash: hashOf(g1, stay),
      snapshot: {
        ...SNAPSHOT,
        avgNightPrice: '95.00',
        overrides: { price: true, checkInTime: false, checkOutTime: false },
      },
    })
  })

  test("the stay's own time override still creates a UPD (D8)", () => {
    const stay = { ...STAY, checkInTime: '12:00', checkInOverridden: true }
    expect(plan({ stay, existingRows: [exported] }).toAdd[0]?.action).toBe(
      'UPD',
    )
  })

  test("a date change takes today's time for the changed day; the unchanged side stays frozen", () => {
    const stay = {
      ...STAY,
      departureOn: '2027-01-14',
      checkInTime: '14:00',
      checkOutTime: '10:00',
    }
    const result = plan({ stay, existingRows: [exported] })
    expect(result.toAdd[0]?.snapshot).toEqual({
      ...SNAPSHOT,
      departureOn: '2027-01-14',
      checkOutTime: '10:00',
    })
  })

  test('leaving early on the arrival day after export gives a UPD with a same-day departure, never stuck (M4)', () => {
    const stay = { ...STAY, leftEarlyOn: STAY.arrivalOn }
    const result = plan({ stay, existingRows: [exported] })
    expect(result.blockers).toEqual([])
    expect(result.toAdd).toHaveLength(1)
    expect(result.toAdd[0]).toMatchObject({
      action: 'UPD',
      snapshot: { departureOn: STAY.arrivalOn },
    })
  })

  test("with the 'del' rule, leaving on the arrival day gives a DEL instead (M4 owner question)", () => {
    const stay = { ...STAY, leftEarlyOn: STAY.arrivalOn }
    const result = plan({
      stay,
      existingRows: [exported],
      leftOnArrivalDayRule: 'del',
    })
    expect(result.toAdd.map((r) => r.action)).toEqual(['DEL'])
  })

  test.each(['exported', 'submitted'] as const)(
    'unchanged values (%s) add nothing',
    (status) => {
      expect(plan({ existingRows: [{ ...exported, status }] })).toEqual({
        toAdd: [],
        toVoid: [],
        blockers: [],
        exportable: [],
      })
    },
  )

  test('a changed date adds UPD with the same register uin', () => {
    const result = plan({
      stay: { ...STAY, departureOn: '2027-01-14' },
      existingRows: [exported],
    })
    expect(result.toAdd).toHaveLength(1)
    expect(result.toAdd[0]).toMatchObject({
      action: 'UPD',
      registerUin: 'uin-1',
    })
    expect(result.toAdd[0]?.rowHash).toBe(
      hashOf(g1, { ...STAY, departureOn: '2027-01-14' }),
    )
  })

  test('corrected guest data adds UPD', () => {
    const fixed = guest('g1', { ...BG_IDENTITY, lastName: 'Йорданов' })
    expect(
      plan({ guests: [fixed], existingRows: [exported] }).toAdd[0]?.action,
    ).toBe('UPD')
  })

  test('leaving early adds UPD', () => {
    const result = plan({
      stay: { ...STAY, leftEarlyOn: '2027-01-12' },
      existingRows: [exported],
    })
    expect(result.toAdd[0]?.action).toBe('UPD')
  })

  test('an edit that changes nothing adds nothing', () => {
    expect(
      plan({
        guests: [guest('g1', { ...BG_IDENTITY })],
        existingRows: [exported],
      }).toAdd,
    ).toEqual([])
  })

  test('a second change voids the pending UPD and adds a fresh UPD', () => {
    const pendingUpd = row({
      action: 'UPD',
      status: 'pending',
      rowHash: 'older-change',
      registerUin: 'uin-1',
    })
    const result = plan({
      stay: { ...STAY, departureOn: '2027-01-14' },
      existingRows: [exported, pendingUpd],
    })
    expect(result.toVoid).toEqual([
      { id: pendingUpd.id, reason: 'values_changed' },
    ])
    expect(result.toAdd).toHaveLength(1)
    expect(result.toAdd[0]).toMatchObject({
      action: 'UPD',
      registerUin: 'uin-1',
    })
  })

  test('a pending UPD that still matches is kept', () => {
    const stay = { ...STAY, departureOn: '2027-01-14' }
    const pendingUpd = row({
      action: 'UPD',
      status: 'pending',
      rowHash: hashOf(g1, stay),
      registerUin: 'uin-1',
    })
    expect(plan({ stay, existingRows: [exported, pendingUpd] })).toEqual({
      toAdd: [],
      toVoid: [],
      blockers: [],
      exportable: [
        {
          registrationId: pendingUpd.id,
          content: built(g1, stay, A10).content,
        },
      ],
    })
  })

  test('changing back voids the pending UPD', () => {
    const pendingUpd = row({
      action: 'UPD',
      status: 'pending',
      rowHash: 'other',
    })
    const result = plan({ existingRows: [exported, pendingUpd] })
    expect(result.toVoid).toEqual([
      { id: pendingUpd.id, reason: 'values_changed' },
    ])
    expect(result.toAdd).toEqual([])
  })

  test('compares with the last done UPD, not the original NEW', () => {
    const stay = { ...STAY, departureOn: '2027-01-14' }
    const doneUpd = row({
      action: 'UPD',
      status: 'done_in_portal',
      rowHash: hashOf(g1, stay),
      registerUin: 'uin-1',
    })
    expect(plan({ stay, existingRows: [exported, doneUpd] }).toAdd).toEqual([])
  })

  test('uses creation time, not list order, to find the latest row', () => {
    const stay = { ...STAY, departureOn: '2027-01-14' }
    const doneUpd = row({
      action: 'UPD',
      status: 'done_in_portal',
      rowHash: hashOf(g1, stay),
      registerUin: 'uin-1',
    })
    expect(plan({ stay, existingRows: [doneUpd, exported] }).toAdd).toEqual([])
  })
})

describe('cancellation and no-show after export', () => {
  const exported = row({
    status: 'submitted',
    rowHash: CURRENT,
    registerUin: 'uin-1',
    snapshot: SNAPSHOT,
  })
  const cancelled = { ...STAY, status: 'cancelled' as const }

  test('cancellation adds DEL with the same register uin and the place of the exported row', () => {
    const result = plan({ stay: cancelled, existingRows: [exported] })
    expect(result.toAdd).toEqual([
      {
        id: 'id-1',
        stayId: 'stay-1',
        guestId: 'g1',
        apartmentId: 'apt-a10',
        placeUin: A10.placeUin,
        registerUin: 'uin-1',
        action: 'DEL',
        rowHash: CURRENT,
        snapshot: SNAPSHOT,
      },
    ])
  })

  test('a no-show adds DEL', () => {
    expect(
      plan({ stay: { ...STAY, isNoShow: true }, existingRows: [exported] })
        .toAdd[0]?.action,
    ).toBe('DEL')
  })

  test('does not add a second DEL while one is pending, and lists it as exportable', () => {
    const pendingDel = row({
      action: 'DEL',
      status: 'pending',
      rowHash: hashContent(delContent(g1, SNAPSHOT), KEY),
      registerUin: 'uin-1',
    })
    expect(
      plan({ stay: cancelled, existingRows: [exported, pendingDel] }),
    ).toEqual({
      toAdd: [],
      toVoid: [],
      blockers: [],
      exportable: [
        { registrationId: pendingDel.id, content: delContent(g1, SNAPSHOT) },
      ],
    })
  })

  test('the DEL hash is its DEL content, so the export check passes for it (M1)', () => {
    const result = plan({ stay: cancelled, existingRows: [exported] })
    const del = result.toAdd[0]
    expect(isRowHashCurrent(del.rowHash, delContent(g1, SNAPSHOT), KEY)).toBe(
      true,
    )
  })

  test('does not add a DEL once one is done in the portal', () => {
    const doneDel = row({
      action: 'DEL',
      status: 'done_in_portal',
      rowHash: CURRENT,
    })
    expect(
      plan({ stay: cancelled, existingRows: [exported, doneDel] }).toAdd,
    ).toEqual([])
  })

  test('pending UPD is voided when the stay is then cancelled', () => {
    const pendingUpd = row({ action: 'UPD', status: 'pending', rowHash: 'x' })
    const result = plan({
      stay: cancelled,
      existingRows: [exported, pendingUpd],
    })
    expect(result.toVoid).toEqual([
      { id: pendingUpd.id, reason: 'no_longer_needed' },
    ])
    expect(result.toAdd.map((r) => r.action)).toEqual(['DEL'])
  })

  test('an undone cancellation voids the pending DEL', () => {
    const pendingDel = row({
      action: 'DEL',
      status: 'pending',
      rowHash: CURRENT,
    })
    const result = plan({ existingRows: [exported, pendingDel] })
    expect(result.toVoid).toEqual([
      { id: pendingDel.id, reason: 'cancellation_undone' },
    ])
    expect(result.toAdd).toEqual([])
  })

  test('an undone cancellation after the DEL went out starts a new entry with a new register uin', () => {
    const doneDel = row({
      action: 'DEL',
      status: 'done_in_portal',
      rowHash: CURRENT,
      registerUin: 'old-uin',
    })
    const result = plan({ existingRows: [exported, doneDel] })
    expect(result.toAdd).toHaveLength(1)
    expect(result.toAdd[0]?.action).toBe('NEW')
    expect(result.toAdd[0]?.registerUin).not.toBe('old-uin')
  })
})

describe('room move after export', () => {
  const exported = row({
    status: 'submitted',
    rowHash: CURRENT,
    registerUin: 'uin-old',
  })
  const moved = { ...STAY, apartmentId: A11.id }

  test('adds DEL for the old place and NEW for the new one', () => {
    const result = plan({ stay: moved, existingRows: [exported] })
    expect(
      result.toAdd.map((r) => [r.action, r.apartmentId, r.placeUin]),
    ).toEqual([
      ['DEL', A10.id, A10.placeUin],
      ['NEW', A11.id, A11.placeUin],
    ])
    expect(result.toAdd[0]?.registerUin).toBe('uin-old')
    expect(result.toAdd[1]?.registerUin).not.toBe('uin-old')
    expect(result.toAdd[1]?.rowHash).toBe(hashOf(g1, moved, A11))
  })

  test('the strategy constant can turn it into one UPD that keeps the old register uin', () => {
    const result = plan({
      stay: moved,
      existingRows: [exported],
      roomMoveStrategy: 'upd_at_new_place',
    })
    expect(result.toAdd).toHaveLength(1)
    expect(result.toAdd[0]).toMatchObject({
      action: 'UPD',
      apartmentId: A11.id,
      registerUin: 'uin-old',
    })
  })

  test('upd_at_new_place settles: once the UPD is planned or exported, later runs add nothing (M1)', () => {
    const strategy = { roomMoveStrategy: 'upd_at_new_place' as const }
    const first = plan({ stay: moved, existingRows: [exported], ...strategy })
    const afterPlanning = [exported, ...stored(first.toAdd, 'pending')]
    expect(
      plan({ stay: moved, existingRows: afterPlanning, ...strategy }),
    ).toEqual({
      toAdd: [],
      toVoid: [],
      blockers: [],
      exportable: [
        {
          registrationId: first.toAdd[0]?.id,
          content: built(g1, moved, A11).content,
        },
      ],
    })
    const afterExport = [exported, ...stored(first.toAdd, 'exported')]
    expect(
      plan({ stay: moved, existingRows: afterExport, ...strategy }),
    ).toEqual({ toAdd: [], toVoid: [], blockers: [], exportable: [] })
  })

  test('upd_at_new_place: after the move went out, a cancellation deletes the entry at the new place only', () => {
    const strategy = { roomMoveStrategy: 'upd_at_new_place' as const }
    const first = plan({ stay: moved, existingRows: [exported], ...strategy })
    const afterExport = [exported, ...stored(first.toAdd, 'exported')]
    const result = plan({
      stay: { ...moved, status: 'cancelled' },
      existingRows: afterExport,
      ...strategy,
    })
    expect(
      result.toAdd.map((r) => [r.action, r.apartmentId, r.registerUin]),
    ).toEqual([['DEL', A11.id, 'uin-old']])
  })

  test('upd_at_new_place: moving back before the UPD went out voids it and leaves the first place alone', () => {
    const strategy = { roomMoveStrategy: 'upd_at_new_place' as const }
    const first = plan({ stay: moved, existingRows: [exported], ...strategy })
    const pendingMove = stored(first.toAdd, 'pending')
    const result = plan({
      existingRows: [exported, ...pendingMove],
      ...strategy,
    })
    expect(result.toAdd).toEqual([])
    expect(result.toVoid).toEqual([
      { id: pendingMove[0]?.id, reason: 'no_longer_needed' },
    ])
  })

  test('upd_at_new_place: moving back after the UPD went out moves the same entry back', () => {
    const strategy = { roomMoveStrategy: 'upd_at_new_place' as const }
    const first = plan({ stay: moved, existingRows: [exported], ...strategy })
    const afterExport = [exported, ...stored(first.toAdd, 'exported')]
    const back = plan({ existingRows: afterExport, ...strategy })
    expect(
      back.toAdd.map((r) => [r.action, r.apartmentId, r.registerUin]),
    ).toEqual([['UPD', A10.id, 'uin-old']])
    const settled = [...afterExport, ...stored(back.toAdd, 'exported')]
    expect(plan({ existingRows: settled, ...strategy }).toAdd).toEqual([])
  })

  test('moving back after a done DEL starts a fresh entry in the first place', () => {
    const doneDel = row({
      action: 'DEL',
      status: 'done_in_portal',
      rowHash: CURRENT,
      registerUin: 'uin-old',
    })
    const newAtA11 = row({
      apartmentId: A11.id,
      placeUin: A11.placeUin ?? '',
      rowHash: hashOf(g1, moved, A11),
      registerUin: 'uin-a11',
    })
    const result = plan({ existingRows: [exported, doneDel, newAtA11] })
    expect(result.toAdd.map((r) => [r.action, r.apartmentId])).toEqual([
      ['DEL', A11.id],
      ['NEW', A10.id],
    ])
  })
})

describe('blockers and protection', () => {
  test('a missing place uin blocks the row', () => {
    const result = plan({ apartments: [{ ...A10, placeUin: null }, A11] })
    expect(result.toAdd).toEqual([])
    expect(result.blockers).toEqual([
      { guestId: 'g1', apartmentId: A10.id, kind: 'place_uin_missing' },
    ])
  })

  test('a missing price blocks the row', () => {
    const result = plan({
      apartments: [{ ...A10, defaultNightPrice: null }, A11],
    })
    expect(result.blockers.map((b) => b.kind)).toEqual(['price_missing'])
  })

  test('an invalid guest blocks only that guest', () => {
    const bad = guest('g2', { ...BG_IDENTITY, egn: undefined })
    const result = plan({ guests: [g1, bad] })
    expect(result.toAdd.map((r) => r.guestId)).toEqual(['g1'])
    expect(result.blockers).toEqual([
      {
        guestId: 'g2',
        apartmentId: A10.id,
        kind: 'missing_field',
        field: 'egn',
      },
    ])
  })

  test('a blocked guest keeps the rows they already have', () => {
    const exported = row({ status: 'exported', rowHash: CURRENT })
    const broken = guest('g1', { ...BG_IDENTITY, birthDate: 'nope' })
    const result = plan({ guests: [broken], existingRows: [exported] })
    expect(result.toAdd).toEqual([])
    expect(result.toVoid).toEqual([])
  })

  test('a purged guest is not turned into a cancellation', () => {
    const exported = row({ status: 'exported', rowHash: CURRENT })
    const purged = guest('g1', null)
    expect(plan({ guests: [purged], existingRows: [exported] })).toEqual({
      toAdd: [],
      toVoid: [],
      blockers: [],
      exportable: [],
    })
  })

  test('a guest back to draft after export is held as reported: no DEL, pending rows voided (L4)', () => {
    const exported = row({ status: 'exported', rowHash: CURRENT })
    const pendingUpd = row({ action: 'UPD', status: 'pending', rowHash: 'x' })
    const draft = guest('g1', BG_IDENTITY, { status: 'draft' })
    expect(
      plan({ guests: [draft], existingRows: [exported, pendingUpd] }),
    ).toEqual({
      toAdd: [],
      toVoid: [{ id: pendingUpd.id, reason: 'no_longer_needed' }],
      blockers: [],
      exportable: [],
    })
  })

  test('a draft guest of a cancelled stay still gets the DEL', () => {
    const exported = row({ status: 'exported', rowHash: CURRENT })
    const draft = guest('g1', BG_IDENTITY, { status: 'draft' })
    expect(
      plan({
        stay: { ...STAY, status: 'cancelled' },
        guests: [draft],
        existingRows: [exported],
      }).toAdd.map((r) => r.action),
    ).toEqual(['DEL'])
  })

  test('rows of another guest do not affect this guest', () => {
    const other = row({ guestId: 'g9', status: 'exported', rowHash: 'x' })
    expect(plan({ existingRows: [other] }).toAdd).toHaveLength(1)
  })

  test('plans 2000 guests', () => {
    const many = Array.from({ length: 2000 }, (_, i) =>
      guest(`m${i}`, BG_IDENTITY),
    )
    expect(plan({ guests: many }).toAdd).toHaveLength(2000)
  })
})
