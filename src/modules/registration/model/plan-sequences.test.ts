// Multi-step sequences from review B (registration): plan, store, export, apply to a fake portal, and check the
// register never loses a guest, never gets a correction for an entry it lacks, and planning settles.
import { describe, expect, test } from 'vitest'
import { buildDelContent } from './esti-content'
import { planRegistrationRows } from './plan-rows'
import type { PlanInput, RegistrationPlan } from './plan-rows'
import { isRowHashCurrent } from './row-hash'
import {
  A10,
  A11,
  BG_IDENTITY,
  STAY,
  guest,
  hashKey,
} from './fixtures.test-support'
import type { RoomMoveStrategy } from './open-questions'
import type {
  ExistingRegistration,
  PlanApartment,
  PlanGuest,
  PlanStay,
  RowSnapshot,
} from './types'

const KEY = hashKey()
const NO_SNAPSHOT: RowSnapshot = {
  arrivalOn: '1970-01-01',
  departureOn: '1970-01-02',
  checkInTime: '00:00',
  checkOutTime: '00:01',
  room: '',
  avgNightPrice: '0.00',
  overrides: null,
}

interface PortalEntry {
  readonly guestId: string
  readonly arrivalOn: string | undefined
  readonly departureOn: string | undefined
  readonly checkInTime: string | undefined
  readonly price: string | undefined
}

/** A fake register: NEW creates, UPD (by register uin, any place) replaces, DEL removes. Errors are recorded. */
class Register {
  rows: ExistingRegistration[] = []
  readonly portal = new Map<string, PortalEntry>()
  readonly errors: string[] = []
  apartments: readonly PlanApartment[] = [A10, A11]
  private clock = 0
  private ids = 0
  private uins = 0
  private batches = new Map<string, number>()
  private batchNo = 0

  constructor(private readonly strategy: RoomMoveStrategy = 'del_and_new') {}

  plan(
    stay: PlanStay,
    guests: readonly PlanGuest[],
    extra: Partial<PlanInput> = {},
  ): RegistrationPlan {
    const result = planRegistrationRows({
      stay,
      guests,
      apartments: this.apartments,
      existingRows: this.rows,
      hashKey: KEY,
      roomMoveStrategy: this.strategy,
      newId: () => `id${(this.ids += 1)}`,
      newRegisterUin: () => `U${(this.uins += 1)}`,
      ...extra,
    })
    const voided = new Set(result.toVoid.map((v) => v.id))
    for (const row of this.rows.filter((r) => voided.has(r.id)))
      if (row.status !== 'pending')
        this.errors.push(`voided a ${row.status} row`)
    this.rows = [
      ...this.rows.map((r) =>
        voided.has(r.id) ? { ...r, status: 'void' as const } : r,
      ),
      ...result.toAdd.map((a) => ({
        ...a,
        estiRegistrationId: null,
        status: 'pending' as const,
        createdAt: new Date(Date.UTC(2027, 0, 1, 0, 0, (this.clock += 1))),
      })),
    ]
    return result
  }

  /** Marks every pending row exported in one batch; `upload` also applies it to the portal. */
  export(upload = true): number {
    this.batchNo += 1
    const order = ['NEW', 'UPD', 'DEL']
    const pending = this.rows
      .filter((r) => r.status === 'pending')
      .sort((a, b) => order.indexOf(a.action) - order.indexOf(b.action))
    for (const row of pending) this.batches.set(row.id, this.batchNo)
    const ids = new Set(pending.map((r) => r.id))
    this.rows = this.rows.map((r) =>
      ids.has(r.id) ? { ...r, status: 'exported' as const } : r,
    )
    if (upload) pending.forEach((r) => this.apply(r))
    return this.batchNo
  }

  /** "Discard batch": the file was never uploaded, so its rows go back to pending. */
  discard(batch: number): void {
    this.rows = this.rows.map((r) =>
      this.batches.get(r.id) === batch && r.status === 'exported'
        ? { ...r, status: 'pending' as const }
        : r,
    )
  }

  /** Corrections off: the owner makes the pending UPD/DEL by hand and marks it done. */
  doneInPortal(): void {
    const due = this.rows.filter(
      (r) => r.status === 'pending' && r.action !== 'NEW',
    )
    const ids = new Set(due.map((r) => r.id))
    this.rows = this.rows.map((r) =>
      ids.has(r.id) ? { ...r, status: 'done_in_portal' as const } : r,
    )
    due.forEach((r) => this.apply(r))
  }

  private apply(row: ExistingRegistration): void {
    const key = `${row.placeUin}|${row.registerUin}`
    const entry: PortalEntry = {
      guestId: row.guestId,
      arrivalOn: row.snapshot?.arrivalOn,
      departureOn: row.snapshot?.departureOn,
      checkInTime: row.snapshot?.checkInTime,
      price: row.snapshot?.avgNightPrice,
    }
    if (row.action === 'NEW') {
      if (this.portal.has(key)) this.errors.push(`NEW for existing ${key}`)
      this.portal.set(key, entry)
      return
    }
    const found = [...this.portal.keys()].find((k) =>
      k.endsWith(`|${row.registerUin}`),
    )
    if (row.action === 'UPD' && found !== undefined) {
      this.portal.delete(found)
      this.portal.set(key, entry)
    } else if (row.action === 'DEL' && this.portal.has(key)) {
      this.portal.delete(key)
    } else {
      this.errors.push(`${row.action} for unknown ${key}`)
    }
  }

  entriesOf(guestId: string): readonly [string, PortalEntry][] {
    return [...this.portal.entries()].filter(([, e]) => e.guestId === guestId)
  }
}

const g1 = guest('g1')
const edited = guest('g1', { ...BG_IDENTITY, documentNumber: '999999999' })
const settled = (p: RegistrationPlan): boolean =>
  p.toAdd.length === 0 && p.toVoid.length === 0

describe('H1: a room move into a blocked place', () => {
  test.each([
    ['no place uin', { ...A11, placeUin: null }, 'place_uin_missing'],
    ['no price', { ...A11, defaultNightPrice: null }, 'price_missing'],
  ] as const)(
    'with %s keeps the old entry and reports the blocker',
    (_n, blocked, kind) => {
      for (const strategy of ['del_and_new', 'upd_at_new_place'] as const) {
        const r = new Register(strategy)
        r.apartments = [A10, blocked]
        r.plan(STAY, [g1])
        r.export()
        const moved = r.plan({ ...STAY, apartmentId: A11.id }, [g1])
        r.export()
        expect(moved.toAdd).toEqual([])
        expect(moved.blockers.map((b) => b.kind)).toEqual([kind])
        expect(r.entriesOf('g1')).toHaveLength(1)
        // Once the new place is fixed, the move goes through and settles.
        r.apartments = [A10, A11]
        r.plan({ ...STAY, apartmentId: A11.id }, [g1])
        r.export()
        expect(r.entriesOf('g1').map(([k]) => k.split('|')[0])).toEqual([
          A11.placeUin,
        ])
        expect(settled(r.plan({ ...STAY, apartmentId: A11.id }, [g1]))).toBe(
          true,
        )
        expect(r.errors).toEqual([])
      }
    },
  )

  test('a pending NEW at the old place is voided while the new place is blocked', () => {
    const r = new Register()
    r.apartments = [A10, { ...A11, placeUin: null }]
    r.plan(STAY, [g1])
    const moved = r.plan({ ...STAY, apartmentId: A11.id }, [g1])
    expect(moved.toVoid.map((v) => v.reason)).toEqual(['no_longer_needed'])
    expect(moved.exportable).toEqual([])
  })
})

describe('H2: discarding an older batch after a later correction was reported', () => {
  test.each(['done in the portal', 'exported in a later batch'] as const)(
    'registers the guest afresh when the UPD was %s',
    (how) => {
      const r = new Register()
      r.plan(STAY, [g1])
      const first = r.export(false) // file never uploaded
      r.plan(STAY, [edited])
      if (how === 'done in the portal') r.doneInPortal()
      else r.export(false)
      // Done in the portal, the UPD already failed there (the entry was never uploaded): that is the scenario.
      const before = r.errors.length
      r.discard(first)
      const replanned = r.plan(STAY, [edited])
      expect(replanned.toAdd.map((a) => a.action)).toEqual(['NEW'])
      r.export()
      expect(r.entriesOf('g1')).toHaveLength(1)
      expect(settled(r.plan(STAY, [edited]))).toBe(true)
      expect(r.errors.slice(before)).toEqual([])
    },
  )

  test('a discarded NEW whose data did not change is kept and exported again, not voided', () => {
    const r = new Register()
    r.plan(STAY, [g1])
    const first = r.export(false)
    r.discard(first)
    const again = r.plan(STAY, [g1])
    expect(settled(again)).toBe(true)
    expect(again.exportable).toHaveLength(1)
  })
})

describe('M1: DEL rows pass the hash check and never loop', () => {
  test('export, edit (UPD pending), cancel: the DEL hashes its own content with the current identity', () => {
    const r = new Register()
    r.plan(STAY, [g1])
    r.export()
    r.plan(STAY, [edited])
    const cancelled = { ...STAY, status: 'cancelled' as const }
    const result = r.plan(cancelled, [edited])
    const del = result.toAdd.find((a) => a.action === 'DEL')
    const content = buildDelContent({
      guest: edited,
      snapshot: del?.snapshot ?? NO_SNAPSHOT,
      placeUin: del?.placeUin ?? '',
      floor: A10.floor,
    })
    expect(
      content.ok && isRowHashCurrent(del?.rowHash ?? null, content.value, KEY),
    ).toBe(true)
    const again = r.plan(cancelled, [edited])
    expect(settled(again)).toBe(true)
    expect(again.exportable.map((e) => e.registrationId)).toEqual([del?.id])
  })

  test('an identity edit after the DEL was planned replaces the DEL instead of looping', () => {
    const r = new Register()
    r.plan(STAY, [g1])
    r.export()
    const cancelled = { ...STAY, status: 'cancelled' as const }
    r.plan(cancelled, [g1])
    const replanned = r.plan(cancelled, [edited])
    expect(replanned.toAdd.map((a) => a.action)).toEqual(['DEL'])
    expect(replanned.toVoid.map((v) => v.reason)).toEqual(['values_changed'])
    expect(settled(r.plan(cancelled, [edited]))).toBe(true)
    r.export()
    expect(r.entriesOf('g1')).toEqual([])
    expect(r.errors).toEqual([])
  })
})

describe('M2: overrides after export (D8)', () => {
  test('a removed time override gives a UPD back to the default (S1)', () => {
    const r = new Register()
    r.plan({ ...STAY, checkInTime: '12:00', checkInOverridden: true }, [g1])
    r.export()
    const back = r.plan(STAY, [g1])
    expect(back.toAdd.map((a) => a.action)).toEqual(['UPD'])
    r.export()
    expect(r.entriesOf('g1')[0]?.[1].checkInTime).toBe('15:00')
    expect(settled(r.plan(STAY, [g1]))).toBe(true)
  })

  test('a removed price override gives a UPD back to the default (S2)', () => {
    const r = new Register()
    r.plan({ ...STAY, priceOverride: '95.00' }, [g1])
    r.export()
    r.plan(STAY, [g1])
    r.export()
    expect(r.entriesOf('g1')[0]?.[1].price).toBe('120.00')
    expect(settled(r.plan(STAY, [g1]))).toBe(true)
  })

  test('a Beds24 date change that drops the override reports the default time on the new dates (S1b)', () => {
    const r = new Register()
    r.plan({ ...STAY, checkInTime: '12:00', checkInOverridden: true }, [g1])
    r.export()
    r.plan({ ...STAY, arrivalOn: '2027-01-11', departureOn: '2027-01-14' }, [
      g1,
    ])
    r.export()
    expect(r.entriesOf('g1')[0]?.[1]).toMatchObject({
      arrivalOn: '2027-01-11',
      checkInTime: '15:00',
    })
  })

  test('with only the check-out overridden, a new default check-in makes no UPD (S13)', () => {
    const r = new Register()
    const late = { ...STAY, checkOutTime: '13:00', checkOutOverridden: true }
    r.plan(late, [g1])
    r.export()
    expect(r.plan({ ...late, checkInTime: '14:00' }, [g1]).toAdd).toEqual([])
  })
})

describe('M3 and L4: a stay that may still happen is held, never deleted', () => {
  test('a booking back to request/inquiry keeps its entry and says why (S3)', () => {
    const r = new Register()
    r.plan(STAY, [g1])
    r.export()
    const result = r.plan({ ...STAY, status: 'pending' }, [g1])
    expect(result.toAdd).toEqual([])
    expect(result.blockers).toEqual([
      { guestId: null, apartmentId: null, kind: 'stay_unconfirmed' },
    ])
    expect(settled(r.plan(STAY, [g1]))).toBe(true)
  })

  test('a guest back to draft keeps the entry (S24)', () => {
    const r = new Register()
    r.plan(STAY, [g1])
    r.export()
    expect(
      r.plan(STAY, [guest('g1', BG_IDENTITY, { status: 'draft' })]).toAdd,
    ).toEqual([])
  })
})

describe("M4: a late guest's own dates follow the stay", () => {
  const late = guest('g2', BG_IDENTITY, { arrivalOn: '2027-01-11' })

  test('a booking moved later reports the late guest inside the new stay (S6)', () => {
    const r = new Register()
    r.plan(STAY, [g1, late])
    r.export()
    r.plan({ ...STAY, arrivalOn: '2027-01-20', departureOn: '2027-01-23' }, [
      g1,
      late,
    ])
    r.export()
    expect(r.entriesOf('g2')[0]?.[1]).toMatchObject({
      arrivalOn: '2027-01-20',
      departureOn: '2027-01-23',
    })
  })

  test('own dates that no longer overlap are held with a guestDates blocker, never exported outside (S6b)', () => {
    const r = new Register()
    r.plan(STAY, [g1, late])
    r.export()
    const result = r.plan(
      { ...STAY, arrivalOn: '2027-01-05', departureOn: '2027-01-08' },
      [g1, late],
    )
    expect(result.toAdd.filter((a) => a.guestId === 'g2')).toEqual([])
    expect(result.blockers).toEqual([
      {
        guestId: 'g2',
        apartmentId: A10.id,
        kind: 'invalid_dates',
        field: 'guestDates',
      },
    ])
  })

  test('everyone left before the late guest arrived: the late guest is deleted, the others updated (S7)', () => {
    const r = new Register()
    const later = guest('g2', BG_IDENTITY, { arrivalOn: '2027-01-12' })
    r.plan(STAY, [g1, later])
    r.export()
    const result = r.plan({ ...STAY, leftEarlyOn: '2027-01-11' }, [g1, later])
    expect(result.toAdd.map((a) => [a.guestId, a.action])).toEqual([
      ['g1', 'UPD'],
      ['g2', 'DEL'],
    ])
    r.export()
    expect(r.entriesOf('g2')).toEqual([])
    expect(r.errors).toEqual([])
  })
})

describe('M5: a place uin corrected after export', () => {
  test('the entry stays at its reported place: no UPD for the correction, DEL goes to the old place (S14)', () => {
    const r = new Register()
    r.apartments = [{ ...A10, placeUin: 'P-A10-old' }, A11]
    r.plan(STAY, [g1])
    r.export()
    r.apartments = [{ ...A10, placeUin: 'P-A10-new' }, A11]
    expect(r.plan(STAY, [g1]).toAdd).toEqual([])
    const upd = r.plan(STAY, [edited])
    expect(upd.toAdd.map((a) => [a.action, a.placeUin])).toEqual([
      ['UPD', 'P-A10-old'],
    ])
    const del = r.plan({ ...STAY, status: 'cancelled' }, [edited])
    expect(del.toAdd.map((a) => [a.action, a.placeUin])).toEqual([
      ['DEL', 'P-A10-old'],
    ])
    r.export()
    expect(r.portal.size).toBe(0)
    expect(r.errors).toEqual([])
  })

  test('a new entry after the correction uses the corrected place uin', () => {
    const r = new Register()
    r.apartments = [{ ...A10, placeUin: 'P-A10-new' }, A11]
    expect(r.plan(STAY, [g1]).toAdd[0]?.placeUin).toBe('P-A10-new')
  })
})
