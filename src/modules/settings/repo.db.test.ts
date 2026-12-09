// The settings repo against a real Postgres: defaults, stored values, validation, and the audit row in the same
// transaction as the write.
import { eq, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, beforeEach, describe, expect, inject, test } from 'vitest'
import { listAudit } from '#/modules/audit/index.server'
import {
  LOCK_WAIT_MS,
  isLockTimeout,
  lockNamedXact,
  withLockTimeout,
} from '#/platform/db/lock-timeout'
import {
  getSetting,
  getSettings,
  hasSetting,
  saveHouseRules,
  setSetting,
} from './repo'
import { setting } from './schema'

const db = drizzle(inject('databaseUrl'))
const rules = { en: 'Quiet after 22:00', bg: 'Тишина след 22:00' }
const SHORT_WAIT_MS = 200

beforeEach(async () => {
  await db.delete(setting)
  await db.execute(sql`delete from audit_log`)
})

afterAll(async () => {
  await db.delete(setting)
  await db.execute(sql`delete from audit_log`)
  await db.$client.end()
})

async function storeRaw(key: string, value: unknown) {
  await db.insert(setting).values({ key, value })
}

describe('getSetting', () => {
  test('returns the default when no row exists', async () => {
    expect(await getSetting(db, 'access.lead_hours')).toBe(48)
  })

  test('returns null for a key without a default that is not set', async () => {
    expect(await getSetting(db, 'stay.check_in_time')).toBeNull()
    expect(await getSetting(db, 'checkin.house_rules')).toBeNull()
  })

  test('returns the stored value', async () => {
    await storeRaw('access.lead_hours', 12)
    expect(await getSetting(db, 'access.lead_hours')).toBe(12)
  })

  test('falls back to the default when a stored value is invalid', async () => {
    await storeRaw('access.lead_hours', 'soon')
    expect(await getSetting(db, 'access.lead_hours')).toBe(48)
  })

  test('throws, naming the key only, when a key without a default is invalid', async () => {
    await storeRaw('stay.check_in_time', '99:99')
    const read = getSetting(db, 'stay.check_in_time')
    await expect(read).rejects.toThrow(/stay\.check_in_time/)
    await expect(read).rejects.not.toThrow(/99:99/)
  })
})

describe('hasSetting', () => {
  test('says whether a value is stored, without reading it', async () => {
    expect(await hasSetting(db, 'checkin.house_rules')).toBe(false)
    await storeRaw('checkin.house_rules', { version: 'unreadable' })
    expect(await hasSetting(db, 'checkin.house_rules')).toBe(true)
  })
})

describe('emergency phone', () => {
  test('is null until the owner sets it, then reads back', async () => {
    expect(await getSetting(db, 'contact.emergency_phone')).toBeNull()
    const saved = await setSetting(
      db,
      'contact.emergency_phone',
      '+359 88 123 4567',
      'owner',
    )
    expect(saved.ok).toBe(true)
    expect(await getSetting(db, 'contact.emergency_phone')).toBe(
      '+359 88 123 4567',
    )
  })

  test('the audit row names the key, not the number', async () => {
    await setSetting(db, 'contact.emergency_phone', '+359881234567', 'owner')
    const [row] = await listAudit(db, { limit: 1 })
    expect(JSON.stringify(row)).not.toContain('881234567')
  })
})

describe('clearing the emergency phone', () => {
  test('null removes the number: the setting reads back as null and the row is gone', async () => {
    await setSetting(db, 'contact.emergency_phone', '+359 88 123 4567', 'owner')

    const cleared = await setSetting(
      db,
      'contact.emergency_phone',
      null,
      'owner',
    )

    expect(cleared.ok).toBe(true)
    expect(await getSetting(db, 'contact.emergency_phone')).toBeNull()
    expect(await db.select().from(setting)).toEqual([])
  })

  test('is audited like any change, with the key only', async () => {
    await setSetting(db, 'contact.emergency_phone', '+359 88 123 4567', 'owner')
    await setSetting(db, 'contact.emergency_phone', null, 'owner')

    const rows = await listAudit(db, { limit: 10 })

    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({
      action: 'settings_changed',
      subjectType: 'setting',
      subjectId: 'contact.emergency_phone',
      details: { key: 'contact.emergency_phone' },
    })
  })

  test('clearing a number that was never set is fine', async () => {
    const cleared = await setSetting(
      db,
      'contact.emergency_phone',
      null,
      'owner',
    )
    expect(cleared.ok).toBe(true)
  })

  test('a failing audit write keeps the number', async () => {
    await setSetting(db, 'contact.emergency_phone', '+359 88 123 4567', 'owner')
    // @ts-expect-error not a real actor; forces the audit insert to fail
    const failing = setSetting(db, 'contact.emergency_phone', null, 'robot')

    await expect(failing).rejects.toThrow()
    expect(await getSetting(db, 'contact.emergency_phone')).toBe(
      '+359 88 123 4567',
    )
  })

  test('a bad stored number reads back as null instead of failing the page', async () => {
    await storeRaw('contact.emergency_phone', 'zzz')
    expect(await getSetting(db, 'contact.emergency_phone')).toBeNull()
  })
})

describe('getSettings', () => {
  test('reads several keys in one go, mixing stored values and defaults', async () => {
    await storeRaw('access.pin_length', 8)
    await storeRaw('stay.check_out_time', '11:00')

    const values = await getSettings(db, [
      'access.pin_length',
      'access.lead_hours',
      'stay.check_out_time',
      'stay.check_in_time',
    ])

    expect(values).toEqual({
      'access.pin_length': 8,
      'access.lead_hours': 48,
      'stay.check_out_time': '11:00',
      'stay.check_in_time': null,
    })
  })

  test('returns an empty object for no keys', async () => {
    expect(await getSettings(db, [])).toEqual({})
  })
})

describe('setSetting', () => {
  test('stores the value and writes an audit row naming the key only', async () => {
    const result = await setSetting(db, 'stay.check_in_time', '15:00', 'owner')

    expect(result.ok).toBe(true)
    expect(await getSetting(db, 'stay.check_in_time')).toBe('15:00')
    const audit = await listAudit(db, { limit: 10 })
    expect(audit).toHaveLength(1)
    expect(audit[0]).toMatchObject({
      actor: 'owner',
      action: 'settings_changed',
      subjectType: 'setting',
      subjectId: 'stay.check_in_time',
      details: { key: 'stay.check_in_time' },
    })
    expect(JSON.stringify(audit[0])).not.toContain('15:00')
  })

  test('a second save replaces the value and keeps one row', async () => {
    await setSetting(db, 'access.pin_length', 8, 'owner')
    await setSetting(db, 'access.pin_length', 10, 'owner')

    expect(await getSetting(db, 'access.pin_length')).toBe(10)
    expect(await db.select().from(setting)).toHaveLength(1)
    expect(await listAudit(db, { limit: 10 })).toHaveLength(2)
  })

  test('refuses an invalid value: nothing stored, nothing audited', async () => {
    const result = await setSetting(db, 'access.pin_length', 4, 'owner')

    expect(result).toMatchObject({
      ok: false,
      error: { kind: 'invalid', key: 'access.pin_length' },
    })
    expect(await db.select().from(setting)).toEqual([])
    expect(await listAudit(db, { limit: 10 })).toEqual([])
  })

  test('refuses null, so a key without a default cannot be cleared', async () => {
    await setSetting(db, 'stay.check_in_time', '15:00', 'owner')

    const result = await setSetting(db, 'stay.check_in_time', null, 'owner')

    expect(result).toMatchObject({
      ok: false,
      error: { kind: 'invalid', key: 'stay.check_in_time' },
    })
    expect(await getSetting(db, 'stay.check_in_time')).toBe('15:00')
  })

  test('refuses null for a key that has a default and a non-null schema', async () => {
    const result = await setSetting(db, 'access.lead_hours', null, 'owner')
    expect(result.ok).toBe(false)
  })

  test('refuses an unknown key', async () => {
    const result = await setSetting(db, 'no.such_key', 1, 'owner')
    expect(result).toMatchObject({ ok: false, error: { kind: 'unknown_key' } })
  })

  test('refuses house rules here: they have their own save', async () => {
    const result = await setSetting(
      db,
      'checkin.house_rules',
      { version: 9, text: rules },
      'owner',
    )
    expect(result).toMatchObject({
      ok: false,
      error: { kind: 'use_save_house_rules' },
    })
  })

  test('a failure after the setting write leaves neither row', async () => {
    const failing = db.transaction(async (tx) => {
      await setSetting(tx, 'access.pin_length', 9, 'owner')
      throw new Error('forced failure')
    })

    await expect(failing).rejects.toThrow('forced failure')
    expect(await db.select().from(setting)).toEqual([])
    expect(await listAudit(db, { limit: 10 })).toEqual([])
  })

  test('a failing audit write rolls back the setting', async () => {
    // An actor the audit CHECK refuses makes the audit insert fail after the setting was written.
    // @ts-expect-error not a real actor; forces the audit insert to fail
    const failing = setSetting(db, 'access.pin_length', 9, 'robot')

    await expect(failing).rejects.toThrow()
    expect(await db.select().from(setting)).toEqual([])
  })
})

describe('saveHouseRules', () => {
  test('first save is version 1, each later save adds one', async () => {
    const first = await saveHouseRules(
      db,
      { text: rules, highlights: [] },
      'owner',
    )
    const second = await saveHouseRules(
      db,
      { text: rules, highlights: [] },
      'owner',
    )

    expect(first).toEqual({ ok: true, value: { version: 1 } })
    expect(second).toEqual({ ok: true, value: { version: 2 } })
    expect(await getSetting(db, 'checkin.house_rules')).toEqual({
      version: 2,
      text: rules,
      highlights: [],
    })
  })

  test('several first saves at once get versions 1 to n, none twice', async () => {
    const saves = Array.from({ length: 6 }, (_, i) =>
      saveHouseRules(
        db,
        { text: { en: `Rules ${i}`, bg: `Правила ${i}` }, highlights: [] },
        'owner',
      ),
    )

    const results = await Promise.all(saves)

    const versions = results.map((r) => (r.ok ? r.value.version : -1))
    expect([...versions].sort()).toEqual([1, 2, 3, 4, 5, 6])
    expect(await getSetting(db, 'checkin.house_rules')).toMatchObject({
      version: 6,
    })
  })

  test('bounds its wait for the house-rules lock', async () => {
    const bound = await db.transaction(async (tx) => {
      await saveHouseRules(tx, { text: rules, highlights: [] }, 'owner')
      const result = await tx.execute(
        sql`select current_setting('lock_timeout') as value`,
      )
      return String(result.rows.at(0)?.value)
    })

    expect(bound).toBe(`${LOCK_WAIT_MS / 1000}s`)
  })

  test('a save behind a stuck save gives up with a lock timeout and stores nothing', async () => {
    let release: () => void = () => undefined
    let locked: () => void = () => undefined
    const isLocked = new Promise<void>((resolve) => {
      locked = resolve
    })
    const holder = db.transaction(async (tx) => {
      await lockNamedXact(tx, 'checkin.house_rules')
      locked()
      await new Promise<void>((resolve) => {
        release = resolve
      })
    })
    await isLocked

    // The shorter bound set first is kept by the save's own lock, so the test waits 200 ms, not the default.
    const waited = await db
      .transaction(async (tx) => {
        await withLockTimeout(tx, SHORT_WAIT_MS)
        await saveHouseRules(tx, { text: rules, highlights: [] }, 'owner')
      })
      .then(
        () => 'saved',
        (error: unknown) => (isLockTimeout(error) ? 'timed out' : 'other'),
      )
    release()
    await holder

    expect(waited).toBe('timed out')
    expect(await db.select().from(setting)).toEqual([])
  })

  test('audits as a change of the house rules key, without the text', async () => {
    await saveHouseRules(db, { text: rules, highlights: [] }, 'owner')
    const [row] = await listAudit(db, { limit: 1 })
    expect(row.details).toEqual({ key: 'checkin.house_rules' })
  })

  test('refuses blank text (spaces only) and saves nothing', async () => {
    const result = await saveHouseRules(
      db,
      { text: { en: '   ', bg: ' ' }, highlights: [] },
      'owner',
    )

    expect(result.ok).toBe(false)
    expect(await db.select().from(setting)).toEqual([])
  })

  test('refuses empty text and keeps the old version', async () => {
    await saveHouseRules(db, { text: rules, highlights: [] }, 'owner')
    const result = await saveHouseRules(
      db,
      { text: { en: '', bg: 'x' }, highlights: [] },
      'owner',
    )

    expect(result.ok).toBe(false)
    const [stored] = await db
      .select()
      .from(setting)
      .where(eq(setting.key, 'checkin.house_rules'))
    expect(stored.value).toMatchObject({ version: 1 })
  })
})
