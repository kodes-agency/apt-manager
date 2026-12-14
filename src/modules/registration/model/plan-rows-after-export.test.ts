// The registration row planner after an export: changes to exported rows, and cancellation and no-show.
import { describe, expect, test } from 'vitest'
import type { PlanInput } from './plan-rows'
import { hashContent, isRowHashCurrent } from './row-hash'
import { A10, BG_IDENTITY, STAY, guest, row } from './fixtures.test-support'
import {
  KEY,
  plan,
  built,
  hashOf,
  delContent,
  g1,
  CURRENT,
  SNAPSHOT,
} from './plan-rows.test-support'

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
    'a changed settings %s creates no UPD for an exported stay',
    (_name, patch: Partial<PlanInput>) => {
      expect(plan({ existingRows: [exported], ...patch }).toAdd).toEqual([])
    },
  )

  test("the stay's own price override still creates a UPD", () => {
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

  test("the stay's own time override still creates a UPD", () => {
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

  test('leaving early on the arrival day after export gives a UPD with a same-day departure, never stuck', () => {
    const stay = { ...STAY, leftEarlyOn: STAY.arrivalOn }
    const result = plan({ stay, existingRows: [exported] })
    expect(result.blockers).toEqual([])
    expect(result.toAdd).toHaveLength(1)
    expect(result.toAdd[0]).toMatchObject({
      action: 'UPD',
      snapshot: { departureOn: STAY.arrivalOn },
    })
  })

  test("with the 'del' rule, leaving on the arrival day gives a DEL instead (owner question)", () => {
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

  test('the DEL hash is its DEL content, so the export check passes for it', () => {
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
