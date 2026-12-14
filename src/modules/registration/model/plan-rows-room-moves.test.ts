// The registration row planner: a room move after an export, and the blockers and protection rules.
import { describe, expect, test } from 'vitest'
import {
  A10,
  A11,
  BG_IDENTITY,
  STAY,
  guest,
  row,
} from './fixtures.test-support'
import {
  plan,
  built,
  hashOf,
  stored,
  g1,
  CURRENT,
} from './plan-rows.test-support'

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

  test('upd_at_new_place settles: once the UPD is planned or exported, later runs add nothing', () => {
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

  test('a guest back to draft after export is held as reported: no DEL, pending rows voided', () => {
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
