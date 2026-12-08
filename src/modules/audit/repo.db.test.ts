// The audit repo against a real Postgres: order, details checks, no update path, purge by cutoff.
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import {
  afterAll,
  beforeEach,
  describe,
  expect,
  inject,
  test,
  vi,
} from 'vitest'
import { logError } from '#/platform/log'
import { newId } from '#/shared/ids'
import {
  listAudit,
  nextAuditCursor,
  purgeAuditBefore,
  recordAudit,
} from './repo'
import { auditLog } from './schema'

vi.mock('#/platform/log', () => ({ logError: vi.fn(), logInfo: vi.fn() }))

const db = drizzle(inject('databaseUrl'))
const RESTRICT_VIOLATION = '23001'
const STAY_ID = newId()
const SETTING_KEYS = [
  'access.lead_hours',
  'access.alert_hours',
  'access.protect_hours',
  'links.grace_days',
  'retention.id_days',
]

beforeEach(async () => {
  await db.delete(auditLog)
})

afterAll(async () => {
  await db.delete(auditLog)
  await db.$client.end()
})

async function insertAt(at: string, key: string) {
  await db.execute(
    sql`insert into audit_log (id, at, actor, action, details)
        values (gen_random_uuid()::text, ${at}::timestamptz, 'system', 'settings_changed', ${JSON.stringify({ key })}::jsonb)`,
  )
}

describe('recordAudit and listAudit', () => {
  test('stores the entry and lists newest first', async () => {
    await recordAudit(db, {
      actor: 'owner',
      action: 'access_released',
      subjectType: 'stay',
      subjectId: STAY_ID,
      details: { apartmentCode: 'A10' },
    })
    await recordAudit(db, {
      actor: 'guest',
      action: 'code_not_working_pressed',
      subjectType: 'stay',
      subjectId: STAY_ID,
      details: { apartmentCode: 'A11' },
    })

    const rows = await listAudit(db, { limit: 10 })

    expect(rows.map((r) => r.action)).toEqual([
      'code_not_working_pressed',
      'access_released',
    ])
    expect(rows[1]).toMatchObject({
      actor: 'owner',
      subjectType: 'stay',
      subjectId: STAY_ID,
      details: { apartmentCode: 'A10' },
    })
  })

  test('refuses details with a personal field and writes nothing', async () => {
    await expect(
      recordAudit(db, {
        actor: 'owner',
        action: 'guest_edited',
        subjectType: 'guest',
        subjectId: newId(),
        // @ts-expect-error firstName is not an allowed field
        details: { guestId: newId(), fields: ['sex'], firstName: 'Ann' },
      }),
    ).rejects.toThrow(/guest_edited/)
    expect(await listAudit(db, { limit: 10 })).toEqual([])
  })

  test.each([
    ['a free-text subject id', 'stay', 'Ivan Petrov'],
    ['an EGN as subject id', 'stay', '8503070001'],
    [
      'a link token as subject id',
      'stay',
      'k7Qx2-AbC_9fGh1JkLmNoPqRsTuVwXyZ0123456789ab',
    ],
    ['an unknown subject type', 'person', newId()],
    ['the wrong subject type for the action', 'apartment', newId()],
  ])(
    'refuses %s and writes nothing',
    async (_label, subjectType, subjectId) => {
      await expect(
        recordAudit(db, {
          actor: 'owner',
          action: 'stay_marked_no_show',
          // @ts-expect-error the subject type is a fixed list
          subjectType,
          subjectId,
          details: {},
        }),
      ).rejects.toThrow(/subject/)
      expect(await listAudit(db, { limit: 10 })).toEqual([])
    },
  )

  test.each([
    ['no subject at all', {}],
    ['a subject id without a type', { subjectId: STAY_ID }],
    ['a subject type without an id', { subjectType: 'stay' }],
  ])('refuses %s and writes nothing', async (_label, subject) => {
    const entry = {
      actor: 'owner',
      action: 'stay_marked_no_show',
      details: {},
      ...subject,
    } as const
    // @ts-expect-error the subject is required for this action
    const write = recordAudit(db, entry)

    await expect(write).rejects.toThrow(/subject/)
    expect(await listAudit(db, { limit: 10 })).toEqual([])
  })

  test('refuses a setting key that is not a settings key, as subject id', async () => {
    await expect(
      recordAudit(db, {
        actor: 'owner',
        action: 'settings_changed',
        subjectType: 'setting',
        subjectId: 'ivan.petrov',
        // @ts-expect-error not one of the settings keys
        details: { key: 'ivan.petrov' },
      }),
    ).rejects.toThrow(/subject|details/)
  })

  test('accepts a setting key as the subject id of a setting', async () => {
    await recordAudit(db, {
      actor: 'owner',
      action: 'settings_changed',
      subjectType: 'setting',
      subjectId: 'access.lead_hours',
      details: { key: 'access.lead_hours' },
    })
    expect(await listAudit(db, { limit: 10 })).toHaveLength(1)
  })

  test('refuses an unknown action', async () => {
    await expect(
      recordAudit(db, {
        actor: 'owner',
        // @ts-expect-error not in the catalogue
        action: 'made_up',
        subjectType: 'stay',
        subjectId: STAY_ID,
        details: {},
      }),
    ).rejects.toThrow(/made_up/)
  })

  test('limit and before page through the list', async () => {
    await insertAt('2026-01-01T00:00:00Z', SETTING_KEYS[0])
    await insertAt('2026-01-02T00:00:00Z', SETTING_KEYS[1])
    await insertAt('2026-01-03T00:00:00Z', SETTING_KEYS[2])

    const cutoff = { at: new Date('2026-01-03T00:00:00Z'), id: '00000000' }
    const page = await listAudit(db, { limit: 1, before: cutoff })

    expect(page).toHaveLength(1)
    expect(page[0]?.details).toEqual({ key: SETTING_KEYS[1] })
  })

  test('rows that share one timestamp are neither skipped nor repeated across pages', async () => {
    for (const key of SETTING_KEYS) {
      await insertAt('2026-02-01T10:00:00Z', key)
    }
    await insertAt('2026-02-02T10:00:00Z', 'access.pin_length')

    const seen: string[] = []
    let cursor: Awaited<ReturnType<typeof nextAuditCursor>> = undefined
    for (let guard = 0; guard < 10; guard += 1) {
      const page = await listAudit(db, { limit: 2, before: cursor })
      if (page.length === 0) break
      seen.push(...page.map((r) => r.id))
      cursor = nextAuditCursor(page)
    }

    const all = await listAudit(db, { limit: 100 })
    expect(seen).toHaveLength(6)
    expect(new Set(seen).size).toBe(6)
    expect(seen).toEqual(all.map((r) => r.id))
  })

  test('rows whose time has microseconds are neither skipped nor repeated (a raw insert, not recordAudit)', async () => {
    for (const [index, key] of SETTING_KEYS.slice(0, 4).entries()) {
      await insertAt(
        `2026-03-01T10:00:00.00${index + 1}${index + 1}${index + 1}Z`,
        key,
      )
    }
    await insertAt('2026-03-01T10:00:00.0011Z', 'access.pin_length')

    const seen: string[] = []
    let cursor: Awaited<ReturnType<typeof nextAuditCursor>> = undefined
    for (let guard = 0; guard < 10; guard += 1) {
      const page = await listAudit(db, { limit: 2, before: cursor })
      if (page.length === 0) break
      seen.push(...page.map((r) => r.id))
      cursor = nextAuditCursor(page)
    }

    expect(seen).toHaveLength(5)
    expect(new Set(seen).size).toBe(5)
  })

  test('nextAuditCursor of an empty page is undefined', () => {
    expect(nextAuditCursor([])).toBeUndefined()
  })

  test('stores the time with millisecond precision, so a cursor taken from a row matches the row', async () => {
    await recordAudit(db, {
      actor: 'system',
      action: 'settings_changed',
      subjectType: 'setting',
      subjectId: 'access.lead_hours',
      details: { key: 'access.lead_hours' },
    })
    const [row] = await listAudit(db, { limit: 1 })
    const [stored] = (
      await db.execute(sql`select to_char(at, 'US') as us from audit_log`)
    ).rows
    expect(Number(stored.us) % 1000).toBe(0)
    expect(row.at).toBeInstanceOf(Date)
  })

  test('a row whose details no longer fit the catalogue lists with null details', async () => {
    await db.execute(
      sql`insert into audit_log (id, actor, action, details)
          values (gen_random_uuid()::text, 'system', 'settings_changed', ${JSON.stringify({ key: 'Ivan Petrov' })}::jsonb)`,
    )
    const [row] = await listAudit(db, { limit: 1 })
    expect(row.details).toBeNull()
  })

  test('a legacy row with a personal subject id lists without its subject', async () => {
    await db.execute(
      sql`insert into audit_log (id, actor, action, subject_type, subject_id, details)
          values (gen_random_uuid()::text, 'system', 'guest_entered', 'guest', '8503070001', ${JSON.stringify({ guestId: '8503070001' })}::jsonb)`,
    )
    const [row] = await listAudit(db, { limit: 1 })
    expect(row.subjectId).toBeNull()
    expect(row.subjectType).toBeNull()
    expect(row.details).toBeNull()
  })

  test('a legacy row with an unknown subject type lists without its subject', async () => {
    await db.execute(
      sql`insert into audit_log (id, actor, action, subject_type, subject_id)
          values (gen_random_uuid()::text, 'system', 'guest_entered', 'person', ${newId()})`,
    )
    const [row] = await listAudit(db, { limit: 1 })
    expect([row.subjectType, row.subjectId]).toEqual([null, null])
  })

  test('unreadable rows are logged once per list call, with a count and no ids of rows or values', async () => {
    vi.mocked(logError).mockClear()
    for (let n = 0; n < 3; n += 1) {
      await db.execute(
        sql`insert into audit_log (id, actor, action, details)
            values (gen_random_uuid()::text, 'system', 'settings_changed', ${JSON.stringify({ key: 'Ivan Petrov' })}::jsonb)`,
      )
    }

    await listAudit(db, { limit: 10 })

    expect(logError).toHaveBeenCalledTimes(1)
    expect(logError).toHaveBeenCalledWith('audit_details_unreadable', null, {
      count: 3,
    })
  })

  test('details of a known row are the parsed object', async () => {
    await recordAudit(db, {
      actor: 'owner',
      action: 'code_revoked',
      subjectType: 'access_grant',
      subjectId: newId(),
      details: { grantId: newId(), reason: 'room_changed' },
    })
    const [row] = await listAudit(db, { limit: 1 })
    expect(row.details).toMatchObject({ reason: 'room_changed' })
  })

  test('rejects a limit below 1', async () => {
    await expect(listAudit(db, { limit: 0 })).rejects.toThrow(/limit/)
  })
})

describe('append-only', () => {
  test('a raw UPDATE is refused by the trigger', async () => {
    await recordAudit(db, {
      actor: 'owner',
      action: 'access_released',
      subjectType: 'stay',
      subjectId: STAY_ID,
      details: { apartmentCode: 'A10' },
    })
    const update = db.execute(sql`update audit_log set actor = 'system'`)
    await expect(update).rejects.toMatchObject({
      cause: { code: RESTRICT_VIOLATION },
    })
  })

  test('the repo exports no update path', async () => {
    const repo = await import('./repo')
    expect(
      Object.keys(repo).filter((name) => /update|edit/i.test(name)),
    ).toEqual([])
  })
})

describe('purgeAuditBefore', () => {
  const NOW = new Date('2026-12-08T10:00:00Z')

  test('deletes only rows older than the cutoff', async () => {
    await insertAt('2020-01-01T00:00:00Z', 'retention.id_days')
    await insertAt('2024-06-01T00:00:00Z', 'links.grace_days')
    await insertAt('2026-12-01T00:00:00Z', 'access.lead_hours')

    const deleted = await purgeAuditBefore(
      db,
      new Date('2024-01-01T00:00:00Z'),
      NOW,
    )

    expect(deleted).toBe(1)
    const keys = (await listAudit(db, { limit: 10 })).map((r) => r.details)
    expect(keys).toEqual([
      { key: 'access.lead_hours' },
      { key: 'links.grace_days' },
    ])
  })

  test.each([
    ['one second in the future', new Date(NOW.getTime() + 1000)],
    ['now', NOW],
    ['a month ago', new Date('2026-11-08T10:00:00Z')],
    ['eleven months ago', new Date('2026-01-08T10:00:00Z')],
  ])('refuses a cutoff of %s and deletes nothing', async (_label, cutoff) => {
    await insertAt('2020-01-01T00:00:00Z', 'retention.id_days')

    await expect(purgeAuditBefore(db, cutoff, NOW)).rejects.toThrow(/cutoff/)

    expect(await listAudit(db, { limit: 10 })).toHaveLength(1)
  })

  test('accepts a cutoff of exactly one year ago', async () => {
    await insertAt('2020-01-01T00:00:00Z', 'retention.id_days')
    const deleted = await purgeAuditBefore(
      db,
      new Date('2025-12-08T10:00:00Z'),
      NOW,
    )
    expect(deleted).toBe(1)
  })
})
