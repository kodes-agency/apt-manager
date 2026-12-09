// The v1 schema (docs/data-model.md): the foreign keys and the append-only audit log, tested against the real
// migrations.
import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { afterAll, afterEach, describe, expect, test } from 'vitest'
import { auditLog } from '#/modules/audit/schema'
import { guide, guideBlock } from '#/modules/guides/schema'
import { media } from '#/modules/media/schema'
import { problemReport } from '#/modules/problems/schema'
import { apartment, stay } from '#/modules/stays/schema'
import { resetDatabase } from '#/platform/db/reset-database.test-support'
import {
  db,
  A10_ID,
  FOREIGN_KEY_VIOLATION,
  RESTRICT_VIOLATION,
  RESTRICT_REFUSALS,
  pgCode,
  makeStay,
  seedOneOfEach,
} from './v1-schema.test-support'

// Everything except the seeded apartments goes after each test.
afterEach(async () => {
  await resetDatabase(db)
})

afterAll(async () => {
  await db.$client.end()
})

describe('foreign keys', () => {
  test.each([
    ['stay', 'apartment_id'],
    ['guest_link', 'stay_id'],
    ['check_in', 'stay_id'],
    ['guest', 'check_in_id'],
    ['registration', 'guest_id'],
    ['registration', 'batch_id'],
    ['access_grant', 'access_point_id'],
    ['access_grant', 'replaces_grant_id'],
    ['access_point', 'guide_id'],
    ['guide', 'apartment_id'],
    ['guide_block', 'guide_id'],
    ['problem_report', 'media_id'],
    ['media', 'poster_media_id'],
  ])('%s.%s refuses an id that does not exist', async (table, column) => {
    await seedOneOfEach()
    const code = await pgCode(
      db.execute(
        sql`update ${sql.identifier(table)} set ${sql.identifier(column)} = 'missing'`,
      ),
    )
    expect(code).toBe(FOREIGN_KEY_VIOLATION)
  })

  test('a stay with children cannot be deleted', async () => {
    await seedOneOfEach()
    expect(RESTRICT_REFUSALS).toContain(await pgCode(db.delete(stay)))
  })

  test('an apartment in use cannot be deleted', async () => {
    await makeStay()
    expect(RESTRICT_REFUSALS).toContain(
      await pgCode(db.delete(apartment).where(eq(apartment.id, A10_ID))),
    )
  })

  test('deleting a guide takes its blocks with it', async () => {
    await seedOneOfEach()
    await db.delete(guide)
    expect(await db.select().from(guideBlock)).toHaveLength(0)
  })

  test('deleting a problem photo leaves the report, without the photo', async () => {
    const stayId = await makeStay()
    const mediaId = randomUUID()
    await db.insert(media).values({
      id: mediaId,
      objectKey: randomUUID(),
      kind: 'image',
      purpose: 'problem_report',
      contentType: 'image/jpeg',
      bytes: 10,
    })
    await db.insert(problemReport).values({
      id: randomUUID(),
      stayId,
      clientId: randomUUID(),
      category: 'other',
      mediaId,
    })
    await db.delete(media)
    const [report] = await db.select().from(problemReport)
    expect(report.mediaId).toBeNull()
  })
})

describe('audit_log', () => {
  const row = () => ({ id: randomUUID(), actor: 'system', action: 'test' })

  test('accepts an insert and stamps the time', async () => {
    await db.insert(auditLog).values(row())
    const [saved] = await db.select().from(auditLog)
    expect(saved.at).toBeInstanceOf(Date)
  })

  test('refuses an update', async () => {
    await db.insert(auditLog).values(row())
    expect(await pgCode(db.update(auditLog).set({ action: 'changed' }))).toBe(
      RESTRICT_VIOLATION,
    )
    const [saved] = await db.select().from(auditLog)
    expect(saved.action).toBe('test')
  })

  test('allows a delete (the 2-year purge)', async () => {
    await db.insert(auditLog).values(row())
    await db.delete(auditLog)
    expect(await db.select().from(auditLog)).toHaveLength(0)
  })
})
