// The owner's settings actions against a real Postgres (final review lead items a and b): the audited lockbox code
// reveal, and the per-apartment ЕСТИ fields with their `apartment_changed` row (field names only). The apartment's
// ЕСТИ columns are put back after each test: other files read them.
import { sql } from 'drizzle-orm'
import { afterAll, afterEach, beforeEach, describe, expect, test } from 'vitest'
import { createAccessPoint } from '#/modules/access'
import { listApartments } from '#/modules/stays'
import { newId } from '#/shared/ids'
import { A10_ID, auditRows, cipher, db } from './access-flows.test-support'
import {
  revealLockboxCode,
  updateApartmentEstiByOwner,
} from './settings-owner-actions'

const LOCKBOX_CODE = '61873'
const lockbox = {
  apartmentId: null,
  name: 'Gate lockbox',
  kind: 'lockbox',
  method: 'static_code',
  providerDeviceId: null,
  staticCode: LOCKBOX_CODE,
  instructions: null,
  role: 'fallback',
  showFrom: 'arrival_day',
  active: true,
  sortOrder: 3,
} as const

let saved: { place: unknown; floor: unknown; price: unknown } | null = null

async function a10() {
  const found = (await listApartments(db)).find((a) => a.id === A10_ID)
  if (!found) throw new Error('A10 missing')
  return found
}

beforeEach(async () => {
  await db.execute(sql`truncate access_grant, access_point, audit_log cascade`)
  const [row] = (
    await db.execute(
      sql`select esti_place_uin, floor, esti_avg_night_price from apartment where id = ${A10_ID}`,
    )
  ).rows as ReadonlyArray<Record<string, unknown> | undefined>
  saved = {
    place: row?.esti_place_uin ?? null,
    floor: row?.floor ?? null,
    price: row?.esti_avg_night_price ?? null,
  }
  await db.execute(
    sql`update apartment set esti_place_uin = null, floor = null, esti_avg_night_price = null where id = ${A10_ID}`,
  )
})
afterEach(async () => {
  if (saved === null) return
  await db.execute(sql`
    update apartment set esti_place_uin = ${saved.place}, floor = ${saved.floor},
      esti_avg_night_price = ${saved.price} where id = ${A10_ID}`)
})
afterAll(async () => {
  await db.execute(sql`truncate access_grant, access_point, audit_log cascade`)
  await db.$client.end()
})

describe('revealLockboxCode', () => {
  test('returns the code and writes one lockbox_code_revealed row about the point, without the code', async () => {
    const made = await createAccessPoint(db, cipher, lockbox)
    if (!made.ok) throw new Error('not created')
    await db.execute(sql`truncate audit_log`)

    const code = await revealLockboxCode(made.value.id, { db, cipher })

    expect(code).toBe(LOCKBOX_CODE)
    expect(await auditRows()).toEqual([
      { action: 'lockbox_code_revealed', details: {} },
    ])
    const subject = await db.execute(
      sql`select actor, subject_type, subject_id from audit_log`,
    )
    expect(subject.rows).toEqual([
      {
        actor: 'owner',
        subject_type: 'access_point',
        subject_id: made.value.id,
      },
    ])
    expect(JSON.stringify(subject.rows)).not.toContain(LOCKBOX_CODE)
  })

  test('an unknown, malformed or code-less point reveals nothing and audits nothing', async () => {
    const door = await createAccessPoint(db, cipher, {
      ...lockbox,
      name: 'Plain door',
      kind: 'other',
      method: 'instructions',
      staticCode: undefined,
      instructions: { en: 'Push.', bg: 'Бутни.' },
      role: 'primary',
    })
    if (!door.ok) throw new Error('not created')
    await db.execute(sql`truncate audit_log`)

    expect(await revealLockboxCode(newId(), { db, cipher })).toBeNull()
    expect(await revealLockboxCode("x' or 1=1", { db, cipher })).toBeNull()
    expect(await revealLockboxCode(door.value.id, { db, cipher })).toBeNull()
    expect(await auditRows()).toEqual([])
  })
})

describe('updateApartmentEstiByOwner', () => {
  const values = {
    estiPlaceUin: 'PL12345',
    floor: '3',
    estiAvgNightPrice: '120',
  }

  test('stores the three fields and audits the changed field names, never the values', async () => {
    const result = await updateApartmentEstiByOwner(A10_ID, values, { db })

    expect(result).toEqual({ ok: true, value: { changed: 3 } })
    expect(await a10()).toMatchObject({
      estiPlaceUin: 'PL12345',
      floor: 3,
      estiAvgNightPrice: '120.00',
    })
    const rows = await auditRows()
    expect(rows).toEqual([
      {
        action: 'apartment_changed',
        details: {
          apartmentId: A10_ID,
          fields: ['esti_place_uin', 'floor', 'esti_avg_night_price'],
        },
      },
    ])
    expect(JSON.stringify(rows)).not.toContain('PL12345')
  })

  test('saving the same values again changes nothing and audits nothing; one change audits one field', async () => {
    await updateApartmentEstiByOwner(A10_ID, values, { db })
    await db.execute(sql`truncate audit_log`)

    expect(
      await updateApartmentEstiByOwner(
        A10_ID,
        { ...values, estiAvgNightPrice: '120.00' },
        { db },
      ),
    ).toEqual({ ok: true, value: { changed: 0 } })
    expect(await auditRows()).toEqual([])

    await updateApartmentEstiByOwner(A10_ID, { ...values, floor: '' }, { db })
    expect((await a10()).floor).toBeNull()
    expect(await auditRows()).toEqual([
      {
        action: 'apartment_changed',
        details: { apartmentId: A10_ID, fields: ['floor'] },
      },
    ])
  })

  test('a bad value is refused with every field named, and nothing is stored', async () => {
    const result = await updateApartmentEstiByOwner(
      A10_ID,
      { estiPlaceUin: '=1+2', floor: '3.5', estiAvgNightPrice: '-4' },
      { db },
    )

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.kind).toBe('invalid')
    expect(
      result.error.kind === 'invalid'
        ? Object.keys(result.error.issues).sort()
        : [],
    ).toEqual(['estiAvgNightPrice', 'estiPlaceUin', 'floor'])
    expect(await a10()).toMatchObject({
      estiPlaceUin: null,
      floor: null,
      estiAvgNightPrice: null,
    })
    expect(await auditRows()).toEqual([])
  })

  test.each([
    [{ estiAvgNightPrice: '12.345' }],
    [{ estiAvgNightPrice: '1000000' }],
    [{ floor: '999' }],
    [{ estiPlaceUin: 'x'.repeat(41) }],
    [{ estiPlaceUin: 'PL 1' }],
  ])('refuses %o', async (bad) => {
    const result = await updateApartmentEstiByOwner(
      A10_ID,
      { ...values, ...bad },
      { db },
    )
    expect(result.ok).toBe(false)
  })

  test.each(['СФ-3РФ-1Ц9-А0', 'СФ-3РШ-1Ц9-А0'])(
    'saves the seeded place uin %s, so the panel can be saved as it is shown',
    async (estiPlaceUin) => {
      const result = await updateApartmentEstiByOwner(
        A10_ID,
        { ...values, estiPlaceUin },
        { db },
      )

      expect(result).toEqual({ ok: true, value: { changed: 3 } })
      expect((await a10()).estiPlaceUin).toBe(estiPlaceUin)
    },
  )

  test('an unknown apartment is not found', async () => {
    expect(await updateApartmentEstiByOwner(newId(), values, { db })).toEqual({
      ok: false,
      error: { kind: 'not_found' },
    })
    expect(await auditRows()).toEqual([])
  })
})
