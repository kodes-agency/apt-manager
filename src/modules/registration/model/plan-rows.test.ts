// The registration row planner: new rows, guests waiting for an apartment, missing times and changes before the first
// export. What happens after an export, and room moves and blockers, is in plan-rows-after-export.test.ts and
// plan-rows-room-moves.test.ts.
import { describe, expect, test } from 'vitest'
import {
  A10,
  A11,
  BG_IDENTITY,
  DE_IDENTITY,
  STAY,
  guest,
  row,
} from './fixtures.test-support'
import {
  plan,
  built,
  hashOf,
  g1,
  CURRENT,
  SNAPSHOT,
} from './plan-rows.test-support'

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

  test('an exported stay moved back to the virtual room keeps its entry: no DEL while still active', () => {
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

describe('times not set', () => {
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
