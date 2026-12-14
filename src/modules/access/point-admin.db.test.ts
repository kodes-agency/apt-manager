// The owner's access point screens against a real Postgres: create and edit, the encrypted lockbox code, the audit
// row (field names only) and the refusals.
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, beforeEach, describe, expect, inject, test } from 'vitest'
import { resetDatabase } from '#/platform/db/reset-database.test-support'
import { createFieldCipher } from '#/platform/crypto/field-encryption'
import { newId } from '#/shared/ids'
import {
  createAccessPoint,
  listAccessPointRecords,
  revealStaticCode,
  updateAccessPoint,
} from './point-admin'

const db = drizzle(inject('databaseUrl'))
const cipher = createFieldCipher({
  current: 'v1',
  keys: { v1: Buffer.alloc(32, 7) },
})
const A10_ID = '019b0000-0000-7000-8000-000000000a10'
const LOCKBOX_CODE = '73519'
const KEYPAD = 'AABBCCDDEE10'

const door = {
  apartmentId: A10_ID,
  name: 'A10 door',
  kind: 'apartment_door',
  method: 'provider_code',
  providerDeviceId: KEYPAD,
  staticCode: undefined,
  instructions: null,
  role: 'primary',
  showFrom: 'after_check_in',
  active: true,
  sortOrder: 1,
} as const

const lockbox = {
  apartmentId: null,
  name: 'Lockbox',
  kind: 'lockbox',
  method: 'static_code',
  providerDeviceId: null,
  staticCode: LOCKBOX_CODE,
  instructions: { en: 'By the gate.', bg: 'До портата.' },
  role: 'fallback',
  showFrom: 'arrival_day',
  active: true,
  sortOrder: 2,
} as const

async function audits(): Promise<readonly unknown[]> {
  const result = await db.execute(
    sql`select actor, action, subject_type, details from audit_log order by at, id`,
  )
  return result.rows
}

/** The audit rows as text, without the generated access point id, which can contain a code's digits by chance. */
async function auditText(): Promise<string> {
  return JSON.stringify(await audits(), (key, value: unknown) =>
    key === 'accessPointId' ? undefined : value,
  )
}

beforeEach(async () => {
  await resetDatabase(db)
})
afterAll(async () => {
  await resetDatabase(db)
  await db.$client.end()
})

describe('createAccessPoint', () => {
  test('stores a keypad door and audits the field names, not values', async () => {
    const made = await createAccessPoint(db, cipher, door)

    expect(made.ok).toBe(true)
    const [row] = await listAccessPointRecords(db)
    expect(row).toMatchObject({
      name: 'A10 door',
      method: 'provider_code',
      providerDeviceId: KEYPAD,
      hasStaticCode: false,
    })
    const [entry] = await audits()
    expect(entry).toMatchObject({
      actor: 'owner',
      action: 'access_point_changed',
      subject_type: 'access_point',
    })
    expect(JSON.stringify(entry)).not.toContain(KEYPAD)
  })

  test('encrypts the lockbox code with the row id and reads it back', async () => {
    const made = await createAccessPoint(db, cipher, lockbox)
    if (!made.ok) throw new Error('not created')

    const stored = await db.execute(
      sql`select static_code_enc from access_point where id = ${made.value.id}`,
    )
    const enc = String(stored.rows[0]?.static_code_enc)
    expect(enc).not.toContain(LOCKBOX_CODE)
    expect(await revealStaticCode(db, cipher, made.value.id)).toBe(LOCKBOX_CODE)
    expect(await auditText()).not.toContain(LOCKBOX_CODE)
    const [row] = await listAccessPointRecords(db)
    expect(row.hasStaticCode).toBe(true)
    expect(JSON.stringify(row)).not.toContain(LOCKBOX_CODE)
  })

  test('refuses a keypad id that is not 12 hex digits, without the value in the issue', async () => {
    const made = await createAccessPoint(db, cipher, {
      ...door,
      providerDeviceId: 'not-a-device',
    })

    expect(made).toMatchObject({
      ok: false,
      error: {
        kind: 'invalid',
        issues: [{ field: 'providerDeviceId' }],
      },
    })
    expect(JSON.stringify(made)).not.toContain('not-a-device')
    expect(await listAccessPointRecords(db)).toEqual([])
  })

  test('refuses a static-code point without a code and one-language instructions', async () => {
    const noCode = await createAccessPoint(db, cipher, {
      ...lockbox,
      staticCode: undefined,
    })
    const half = await createAccessPoint(db, cipher, {
      ...lockbox,
      instructions: { en: 'Only English', bg: ' ' },
    })

    expect(noCode).toMatchObject({
      ok: false,
      error: { issues: [{ field: 'staticCode' }] },
    })
    expect(half).toMatchObject({
      ok: false,
      error: { issues: [{ field: 'instructions' }] },
    })
  })

  test('refuses an apartment that does not exist', async () => {
    const made = await createAccessPoint(db, cipher, {
      ...door,
      apartmentId: newId(),
    })

    expect(made).toEqual({ ok: false, error: { kind: 'unknown_apartment' } })
    expect(await audits()).toEqual([])
  })
})

describe('updateAccessPoint', () => {
  test('audits only the fields that changed', async () => {
    const made = await createAccessPoint(db, cipher, door)
    if (!made.ok) throw new Error('not created')

    const saved = await updateAccessPoint(db, cipher, made.value.id, {
      ...door,
      name: 'A10 front door',
      active: false,
    })

    expect(saved).toEqual({ ok: true, value: { changed: true } })
    const entries = await audits()
    expect(entries).toHaveLength(2)
    expect(entries[1]).toMatchObject({
      details: { accessPointId: made.value.id, fields: ['name', 'active'] },
    })
  })

  test('keeps the stored code when the form leaves it out, replaces it when typed', async () => {
    const made = await createAccessPoint(db, cipher, lockbox)
    if (!made.ok) throw new Error('not created')
    const { id } = made.value

    const kept = await updateAccessPoint(db, cipher, id, {
      ...lockbox,
      staticCode: undefined,
    })
    expect(kept).toEqual({ ok: true, value: { changed: false } })
    expect(await revealStaticCode(db, cipher, id)).toBe(LOCKBOX_CODE)
    expect(await audits()).toHaveLength(1)

    const replaced = await updateAccessPoint(db, cipher, id, {
      ...lockbox,
      staticCode: '90210',
    })
    expect(replaced).toEqual({ ok: true, value: { changed: true } })
    expect(await revealStaticCode(db, cipher, id)).toBe('90210')
    expect((await audits())[1]).toMatchObject({
      details: { fields: ['static_code'] },
    })
    expect(await auditText()).not.toContain('90210')
  })

  test('changing the method drops the stored code', async () => {
    const made = await createAccessPoint(db, cipher, lockbox)
    if (!made.ok) throw new Error('not created')

    await updateAccessPoint(db, cipher, made.value.id, {
      ...lockbox,
      method: 'instructions',
      staticCode: undefined,
    })

    expect(await revealStaticCode(db, cipher, made.value.id)).toBeNull()
  })

  test('an unknown id is not found and a bad value changes nothing', async () => {
    const made = await createAccessPoint(db, cipher, door)
    if (!made.ok) throw new Error('not created')

    expect(await updateAccessPoint(db, cipher, newId(), door)).toEqual({
      ok: false,
      error: { kind: 'not_found' },
    })
    const bad = await updateAccessPoint(db, cipher, made.value.id, {
      ...door,
      name: ' ',
    })
    expect(bad).toMatchObject({ ok: false, error: { kind: 'invalid' } })
    expect((await listAccessPointRecords(db))[0]?.name).toBe('A10 door')
  })
})

describe('the Bulgarian name', () => {
  test('is stored as a label with the name, read back and audited by field name', async () => {
    const made = await createAccessPoint(db, cipher, {
      ...door,
      nameBg: 'Врата A10',
    })
    if (!made.ok) throw new Error('not created')

    const [row] = await listAccessPointRecords(db)
    expect(row.label).toEqual({ en: 'A10 door', bg: 'Врата A10' })
    const [entry] = await audits()
    expect(entry).toMatchObject({
      details: { fields: expect.arrayContaining(['name', 'label']) },
    })
    expect(JSON.stringify(entry)).not.toContain('Врата')
  })

  test('an edit that empties it removes the label and audits only that', async () => {
    const made = await createAccessPoint(db, cipher, {
      ...door,
      nameBg: 'Врата A10',
    })
    if (!made.ok) throw new Error('not created')

    const saved = await updateAccessPoint(db, cipher, made.value.id, {
      ...door,
      nameBg: '',
    })

    expect(saved).toEqual({ ok: true, value: { changed: true } })
    const [row] = await listAccessPointRecords(db)
    expect(row.label).toBeNull()
    expect((await audits())[1]).toMatchObject({
      details: { fields: ['label'] },
    })
  })
})
